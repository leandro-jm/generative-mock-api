// API interna da tela (/admin-api): primeiro acesso, cadastro, convites, login, conta, usuários, chaves,
// configurações, módulos e IA. Tudo que é de dados usa o workspace da sessão; nada vem de parâmetro do cliente.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { requireOwnWorkspace, requireUser } from "../auth/guard.ts";
import { clearSessionCookies, sessionToken, setSessionCookie } from "../auth/sessions.ts";
import { MAX_PASSWORD } from "../auth/password-policy.ts";
import { LOGIN_FAILED } from "../engine/auth-routes.ts";
import { HttpError, badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { baseUrl } from "../lib/http.ts";
import { checkModuleDef } from "../engine/def-schema.ts";
import { slugify } from "../lib/util.ts";
import { SETTINGS_BY_KEY } from "../settings/registry.ts";
import type { Workspace } from "../workspaces/service.ts";
import { apiPrefixOf } from "../workspaces/service.ts";

const role = z.enum(["admin", "user"]);
const password = z.string().min(1).max(MAX_PASSWORD);
const email = z.email().max(254);
const name = z.string().trim().min(2).max(100);
const handle = z.string().trim().max(40);
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const out = schema.safeParse(body ?? {});
  if (!out.success) throw badRequest("Dados inválidos.", { errors: out.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
  return out.data;
};

export async function adminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { users, sessions, settings, apiKeys, ai, accounts, invites, audit, workspaces } = ctx;

  /** Sessão nova a cada login (a antiga, se veio no cookie, morre: evita fixação de sessão). */
  const startSession = (req: FastifyRequest, reply: FastifyReply, userId: string) => {
    const old = sessionToken(req);
    if (old) sessions.destroy(old);
    const { token, expiresAt } = sessions.create(userId, settings.num("auth.sessionTtlHours"));
    setSessionCookie(req, reply, token, expiresAt);
    users.touchLogin(userId);
  };
  const workspaceView = (req: FastifyRequest, ws: Workspace | undefined) =>
    ws ? { id: ws.id, handle: ws.handle, apiBase: apiPrefixOf(ws.handle), url: `${baseUrl(req, settings)}${apiPrefixOf(ws.handle)}`, docs: `/w/${ws.handle}/docs` } : null;
  const log = (req: FastifyRequest, action: string, e: { actor?: string | null; target?: string | null; meta?: Record<string, unknown> } = {}) => audit.log(action, { ...e, ip: req.ip });

  // ---------- Primeiro acesso ----------
  app.get("/setup/status", async () => ({
    needsSetup: users.count() === 0,
    setupTokenRequired: Boolean(ctx.env.setupToken),
    appName: settings.str("general.appName"),
    signup: settings.str("auth.signup"),
    minPasswordLength: settings.num("auth.minPasswordLength"),
  }));

  app.post("/setup", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (req, reply) => {
    const body = parse(z.object({ name, email, password, handle: handle.optional(), setupToken: z.string().max(500).optional(), appName: z.string().max(100).optional() }), req.body);
    if (users.count() > 0) throw conflict("O primeiro acesso já foi feito. Entre com seu usuário.");
    if (ctx.env.setupToken) {
      const a = Buffer.from(body.setupToken ?? "");
      const b = Buffer.from(ctx.env.setupToken);
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw forbidden("SETUP_TOKEN inválido.");
    }
    const { user, workspace } = await accounts.register({ name: body.name, email: body.email, password: body.password, handle: body.handle, role: "admin" }, { firstUser: true });
    if (body.appName?.trim()) settings.set("general.appName", body.appName.trim(), user.id);
    startSession(req, reply, user.id);
    log(req, "setup", { actor: user.id, target: workspace.handle });
    return { user, workspace: workspaceView(req, workspace) };
  });

  // ---------- Cadastro e convites ----------
  app.post("/signup", { config: { rateLimit: { max: 5, timeWindow: 3600_000 } } }, async (req, reply) => {
    const mode = settings.str("auth.signup");
    if (mode === "closed") throw forbidden("O cadastro está fechado. Peça um convite ao admin.");
    const body = parse(z.object({ name, email, password, handle: handle.optional(), inviteToken: z.string().max(200).optional() }), req.body);
    if (mode === "invite" && !body.inviteToken) throw forbidden("O cadastro é só por convite.");
    if (users.count() === 0) throw conflict("Faça o primeiro acesso antes.");
    const { user, workspace } = await accounts.register({ name: body.name, email: body.email, password: body.password, handle: body.handle, role: "user", inviteToken: body.inviteToken }, { generic: true });
    startSession(req, reply, user.id);
    log(req, body.inviteToken ? "signup.invite" : "signup", { actor: user.id, target: workspace.handle });
    reply.code(201);
    return { user, workspace: workspaceView(req, workspace) };
  });

  app.get<{ Params: { token: string } }>("/invites/:token/check", { config: { rateLimit: { max: 20, timeWindow: 60_000 } } }, async (req) => {
    const invite = invites.peek(req.params.token);
    return invite ? { valid: true, email: invite.email, role: invite.role } : { valid: false, email: null, role: null };
  });

  app.get("/invites", async (req) => {
    await requireUser(req, ctx, ["admin"]);
    return { data: invites.list(), signup: settings.str("auth.signup") };
  });
  app.post("/invites", async (req, reply) => {
    const p = await requireUser(req, ctx, ["admin"]);
    const body = parse(z.object({ email: email.optional().nullable(), role: role.default("user"), note: z.string().max(200).optional().nullable() }), req.body);
    if (body.email && users.emailTaken(body.email)) throw conflict("Já existe um usuário com este e-mail.");
    const { invite, token } = invites.create({ email: body.email, role: body.role, note: body.note, createdBy: p.userId, ttlHours: settings.num("auth.inviteTtlHours") });
    log(req, "invite.create", { actor: p.userId, target: invite.id, meta: { email: invite.email, role: invite.role } });
    reply.code(201);
    // O token só aparece aqui, uma vez.
    return { invite, token, url: `${baseUrl(req, settings)}/convite/${token}` };
  });
  app.post<{ Params: { id: string } }>("/invites/:id/revoke", async (req) => {
    const p = await requireUser(req, ctx, ["admin"]);
    const invite = invites.revoke(req.params.id);
    log(req, "invite.revoke", { actor: p.userId, target: invite.id });
    return invite;
  });

  // ---------- Sessão ----------
  app.post("/login", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (req, reply) => {
    const body = parse(z.object({ email: z.string().max(254), password: z.string().max(MAX_PASSWORD) }), req.body);
    if (ctx.throttle.lockedFor(body.email, req.ip) > 0) {
      log(req, "login.locked", { meta: { email: body.email.trim().toLowerCase() } });
      throw new HttpError(401, "Não autenticado", LOGIN_FAILED);
    }
    const user = await users.authenticate(body.email, body.password);
    if (!user) {
      ctx.throttle.fail(body.email, req.ip);
      log(req, "login.fail", { meta: { email: body.email.trim().toLowerCase() } });
      throw new HttpError(401, "Não autenticado", LOGIN_FAILED);
    }
    ctx.throttle.succeed(body.email, req.ip);
    startSession(req, reply, user.id);
    log(req, "login", { actor: user.id });
    return { user };
  });

  app.post("/logout", async (req, reply) => {
    const token = sessionToken(req);
    if (token) sessions.destroy(token);
    clearSessionCookies(reply);
    return { ok: true };
  });

  app.get("/me", async (req) => {
    const p = await requireUser(req, ctx);
    return { user: users.get(p.userId), workspace: workspaceView(req, workspaces.byOwner(p.userId)), appName: settings.str("general.appName"), secretGenerated: ctx.env.appSecretGenerated, minPasswordLength: settings.num("auth.minPasswordLength") };
  });

  /** Confere a senha de quem já está logado (troca de senha, exclusão da conta), com o mesmo bloqueio por tentativas do login. */
  const confirmPassword = async (req: FastifyRequest, email: string, pw: string, field: string) => {
    if (ctx.throttle.lockedFor(email, req.ip) > 0) throw new HttpError(429, "Muitas tentativas", "Muitas tentativas com a senha errada. Espere alguns minutos e tente de novo.");
    if (!(await users.authenticate(email, pw))) {
      ctx.throttle.fail(email, req.ip);
      throw badRequest("Senha atual incorreta.", { errors: [{ field, message: "Senha atual incorreta." }] });
    }
    ctx.throttle.succeed(email, req.ip);
  };

  app.patch("/me", async (req, reply) => {
    const p = await requireUser(req, ctx);
    const body = parse(z.object({ name: name.optional(), currentPassword: z.string().max(MAX_PASSWORD).optional(), password: password.optional() }), req.body);
    const me = users.get(p.userId)!;
    if (body.password) {
      await confirmPassword(req, me.email, body.currentPassword ?? "", "currentPassword");
      accounts.checkPassword(body.password, { email: me.email, handle: workspaces.byOwner(p.userId)?.handle });
    }
    const user = await users.update(p.userId, { name: body.name, password: body.password });
    if (body.password) {
      // Trocar a senha derruba todas as sessões; esta continua com um token novo.
      startSession(req, reply, p.userId);
      log(req, "password.change", { actor: p.userId });
    }
    return user;
  });

  // Excluir a própria conta: pede a senha e o handle digitado. Leva junto o workspace, módulos, dados, planos,
  // API keys (e os tokens gerados por elas), sessões e configurações; o handle fica em quarentena.
  app.delete("/me", async (req, reply) => {
    const p = await requireUser(req, ctx);
    const body = parse(z.object({ password: z.string().max(MAX_PASSWORD), confirm: z.string().max(254) }), req.body);
    const me = users.get(p.userId)!;
    const ws = workspaces.byOwner(p.userId);
    const expected = ws?.handle ?? me.email;
    if (body.confirm.trim().toLowerCase().replace(/^@/, "") !== expected) {
      const msg = ws ? `Digite @${ws.handle} para confirmar.` : "Digite seu e-mail para confirmar.";
      throw badRequest(msg, { errors: [{ field: "confirm", message: msg }] });
    }
    if (me.role === "admin" && users.activeAdmins() <= 1) throw conflict("Você é o único admin da instância. Promova outra pessoa a admin antes de excluir sua conta.");
    await confirmPassword(req, me.email, body.password, "password");
    accounts.remove(p.userId);
    ctx.throttle.unlock(me.email);
    clearSessionCookies(reply);
    // O usuário deixa de existir: e-mail e handle ficam no registro para a auditoria continuar legível.
    log(req, "account.delete", { actor: p.userId, target: p.userId, meta: { email: me.email, handle: ws?.handle ?? null } });
    reply.code(204);
    return null;
  });

  // ---------- Painel ----------
  app.get("/stats", async (req) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    const modules = scope.registry.list();
    return {
      modules: modules.length,
      enabledModules: modules.filter((m) => m.enabled).length,
      resources: modules.reduce((a, m) => a + m.resources.length, 0),
      records: modules.reduce((a, m) => a + m.resources.reduce((b, r) => b + r.count, 0), 0),
      apiKeys: apiKeys.list(p.userId).filter((k) => !k.revoked_at).length,
      ai: ai.status(ai.readerFor(p.userId, p.role)),
      publicAccess: scope.settings.str("workspace.publicAccess"),
      workspace: scope.handle,
      limits: {
        modules: workspaces.quota(p.userId, "limits.maxModules"),
        records: workspaces.quota(p.userId, "limits.maxRecordsPerWorkspace"),
        apiKeys: workspaces.quota(p.userId, "limits.maxApiKeys"),
      },
      ...(p.role === "admin" ? { users: users.count() } : {}),
    };
  });

  // ---------- Usuários (admin) ----------
  app.get("/users", async (req) => {
    await requireUser(req, ctx, ["admin"]);
    return { data: users.list().map((u) => ({ ...u, handle: workspaces.byOwner(u.id)?.handle ?? null })) };
  });
  app.post("/users", async (req, reply) => {
    const p = await requireUser(req, ctx, ["admin"]);
    const body = parse(z.object({ name, email, password, role, handle: handle.optional() }), req.body);
    const { user, workspace } = await accounts.register(body);
    log(req, "user.create", { actor: p.userId, target: user.id, meta: { role: user.role, handle: workspace.handle } });
    reply.code(201);
    return { ...user, handle: workspace.handle };
  });
  app.patch<{ Params: { id: string } }>("/users/:id", async (req) => {
    const p = await requireUser(req, ctx, ["admin"]);
    const body = parse(z.object({ name: name.optional(), role: role.optional(), active: z.boolean().optional(), password: password.optional(), handle: handle.optional() }), req.body);
    if (req.params.id === p.userId && (body.active === false || (body.role && body.role !== "admin"))) throw badRequest("Você não pode se desativar nem tirar seu próprio papel de admin.");
    const target = users.get(req.params.id);
    if (!target) throw notFound("Usuário não encontrado.");
    const ws = workspaces.byOwner(target.id);
    if (body.password) accounts.checkPassword(body.password, { email: target.email, handle: ws?.handle });
    const newHandle = body.handle && ws && body.handle !== ws.handle ? accounts.checkHandle(body.handle) : undefined;
    if (newHandle && workspaces.handleTaken(newHandle)) throw conflict(`O handle "${newHandle}" já está em uso.`, { field: "handle" });
    const user = await users.update(req.params.id, { name: body.name, role: body.role, active: body.active, password: body.password });
    // Depois do update: se ele falhar (ex.: último admin), o handle não muda pela metade.
    if (newHandle && ws) workspaces.rename(ws.id, newHandle);
    // Reset de senha pelo admin também libera o bloqueio de login do e-mail.
    if (body.password) ctx.throttle.unlock(target.email);
    if (body.password) log(req, "user.password_reset", { actor: p.userId, target: user.id });
    if (body.role || body.active !== undefined || body.handle) log(req, "user.update", { actor: p.userId, target: user.id, meta: { role: body.role, active: body.active, handle: body.handle } });
    return { ...user, handle: workspaces.byOwner(user.id)?.handle ?? null };
  });
  app.delete<{ Params: { id: string } }>("/users/:id", async (req, reply) => {
    const p = await requireUser(req, ctx, ["admin"]);
    if (req.params.id === p.userId) throw badRequest("Você não pode excluir a si mesmo.");
    const target = users.get(req.params.id);
    const { handle } = accounts.remove(req.params.id);
    log(req, "user.delete", { actor: p.userId, target: req.params.id, meta: { email: target?.email, handle } });
    reply.code(204);
    return null;
  });

  // ---------- Auditoria (admin) ----------
  const auditQuery = z.object({
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    action: z.string().regex(/^[a-z_.]{1,40}$/).optional(),
    q: z.string().trim().max(100).optional(),
  });
  app.get("/audit", async (req) => {
    await requireUser(req, ctx, ["admin"]);
    const q = parse(auditQuery, req.query);
    const limit = q.limit ?? 100;
    const data = audit.list({ ...q, limit });
    // Cursor: o id do último item, se a página veio cheia.
    return { data, next: data.length === limit ? data[data.length - 1].id : null };
  });

  // ---------- API keys ----------
  app.get<{ Querystring: { all?: string } }>("/api-keys", async (req) => {
    const p = await requireUser(req, ctx);
    return { data: apiKeys.list(p.role === "admin" && req.query.all === "1" ? undefined : p.userId) };
  });
  app.post("/api-keys", async (req, reply) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    const body = parse(z.object({ name: z.string().trim().min(1).max(100), scopes: z.array(z.string().regex(/^(\*|[a-z0-9-]+:(\*|read|write)|\*:(read|write))$/, "scope inválido")).min(1).max(50), expiresInDays: z.number().int().min(1).max(3650).nullable().optional() }), req.body);
    const max = workspaces.quota(p.userId, "limits.maxApiKeys");
    if (max && apiKeys.countActive(p.userId) >= max) throw new HttpError(403, "Cota excedida", `Você pode ter até ${max} API keys ativas. Revogue uma antes de criar outra.`, { quota: "apiKeys", limit: max });
    const expiresAt = body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString() : null;
    const created = apiKeys.create({ name: body.name, scopes: body.scopes, userId: p.userId, workspaceId: scope.id, expiresAt });
    log(req, "apikey.create", { actor: p.userId, target: created.key.id, meta: { scopes: body.scopes } });
    reply.code(201);
    return created;
  });
  const ownKey = async (req: FastifyRequest, keyId: string) => {
    const p = await requireUser(req, ctx);
    const key = apiKeys.get(keyId);
    // Chave de outro usuário responde como inexistente (não confirma o id).
    if (!key || (key.user_id !== p.userId && p.role !== "admin")) throw notFound("Chave não encontrada.");
    return { p, key };
  };
  app.post<{ Params: { id: string } }>("/api-keys/:id/revoke", async (req) => {
    const { p } = await ownKey(req, req.params.id);
    apiKeys.revoke(req.params.id);
    log(req, "apikey.revoke", { actor: p.userId, target: req.params.id });
    return apiKeys.get(req.params.id);
  });
  app.delete<{ Params: { id: string } }>("/api-keys/:id", async (req, reply) => {
    const { p } = await ownKey(req, req.params.id);
    apiKeys.remove(req.params.id);
    log(req, "apikey.delete", { actor: p.userId, target: req.params.id });
    reply.code(204);
    return null;
  });

  // ---------- Configurações da instância (admin) ----------
  app.get("/settings", async (req) => {
    await requireUser(req, ctx, ["admin"]);
    return { ...settings.list(), boot: { port: ctx.env.port, dataDir: ctx.env.dataDir, trustProxy: ctx.env.trustProxy, appSecret: ctx.env.appSecretGenerated ? "gerado automaticamente (defina APP_SECRET em produção)" : "definido via env", setupToken: Boolean(ctx.env.setupToken), production: ctx.env.production } };
  });
  app.put("/settings", async (req) => {
    const p = await requireUser(req, ctx, ["admin"]);
    const body = parse(z.object({ values: z.record(z.string(), z.unknown()) }), req.body);
    const errors: { field: string; message: string }[] = [];
    for (const [key, value] of Object.entries(body.values)) {
      try {
        settings.set(key, value, p.userId);
      } catch (err) {
        errors.push({ field: key, message: (err as Error).message });
      }
    }
    log(req, "settings.update", { actor: p.userId, meta: { keys: Object.keys(body.values).filter((k) => !errors.some((e) => e.field === k)) } });
    if (errors.length) throw badRequest("Algumas configurações não foram salvas.", { errors });
    return settings.list();
  });
  app.delete<{ Params: { key: string } }>("/settings/:key", async (req) => {
    const p = await requireUser(req, ctx, ["admin"]);
    settings.reset(req.params.key);
    log(req, "settings.reset", { actor: p.userId, target: req.params.key });
    return settings.list();
  });
  app.get<{ Querystring: { secrets?: string } }>("/settings/export", async (req, reply) => {
    const p = await requireUser(req, ctx, ["admin"]);
    if (req.query.secrets === "1") log(req, "settings.export_secrets", { actor: p.userId });
    reply.header("Content-Disposition", 'attachment; filename="mock-api.env"').type("text/plain; charset=utf-8");
    return settings.exportEnv(req.query.secrets === "1");
  });

  // ---------- Minha conta: configurações do workspace e as minhas (chaves de IA) ----------
  const inherits = (role: string) => role === "admin" || settings.bool("ai.shareInstanceKey");
  app.get("/account/settings", async (req) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    return { ...settings.listAccount(scope.id, p.userId, inherits(p.role)), aiBaseUrls: p.role === "admin" ? null : settings.str("ai.userBaseUrls").split(",").map((s) => s.trim()).filter(Boolean) };
  });
  app.put("/account/settings", async (req) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    const body = parse(z.object({ values: z.record(z.string(), z.unknown()) }), req.body);
    const errors: { field: string; message: string }[] = [];
    for (const [key, value] of Object.entries(body.values)) {
      try {
        const def = SETTINGS_BY_KEY.get(key);
        if (def?.scope === "workspace") settings.setWorkspace(scope.id, key, value);
        else if (def?.scope === "user") settings.setUser(p.userId, key, value, { isAdmin: p.role === "admin" });
        else throw badRequest(def ? `${def.label} é uma configuração da instância (só o admin muda).` : `Configuração desconhecida: ${key}`);
      } catch (err) {
        errors.push({ field: key, message: (err as Error).message });
      }
    }
    if (errors.length) throw badRequest("Algumas configurações não foram salvas.", { errors });
    return settings.listAccount(scope.id, p.userId, inherits(p.role));
  });
  app.delete<{ Params: { key: string } }>("/account/settings/:key", async (req) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    const def = SETTINGS_BY_KEY.get(req.params.key);
    if (def?.scope === "workspace") settings.resetWorkspace(scope.id, def.key);
    else if (def?.scope === "user") settings.resetUser(p.userId, def.key);
    else throw badRequest("Configuração desconhecida ou da instância.");
    return settings.listAccount(scope.id, p.userId, inherits(p.role));
  });

  // ---------- Módulos do meu workspace ----------
  app.get("/modules", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    return { data: scope.registry.list() };
  });
  app.get("/builtins", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    return { data: scope.registry.catalog() };
  });
  app.post("/modules/install", async (req, reply) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    const body = parse(z.object({ slug: z.string().max(48) }), req.body);
    const summary = scope.registry.install(body.slug);
    log(req, "module.install", { actor: p.userId, target: `${scope.handle}/${body.slug}` });
    reply.code(201);
    return summary;
  });
  app.get<{ Params: { slug: string } }>("/modules/:slug", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    const { registry } = scope;
    const def = registry.getAny(req.params.slug);
    const plans = scope.plans.actions(def, registry.customPlans(req.params.slug));
    return { ...registry.summary(req.params.slug), definition: def, planActions: plans, customCharts: (registry.builtin(req.params.slug)?.customCharts ?? []).map((c) => ({ name: c.name, title: c.title, description: c.description })) };
  });
  app.patch<{ Params: { slug: string } }>("/modules/:slug", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    const body = parse(z.object({ enabled: z.boolean() }), req.body);
    scope.registry.setEnabled(req.params.slug, body.enabled);
    return scope.registry.summary(req.params.slug);
  });
  app.post<{ Params: { slug: string } }>("/modules/:slug/reset", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    scope.registry.getAny(req.params.slug);
    scope.registry.reset(req.params.slug);
    return scope.registry.summary(req.params.slug);
  });
  app.post<{ Params: { slug: string } }>("/modules/:slug/generate", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    const body = parse(z.object({ resource: z.string(), count: z.number().int().min(1).max(settings.num("ai.maxRecords")) }), req.body);
    scope.registry.generateMore(req.params.slug, body.resource, body.count);
    return scope.registry.summary(req.params.slug);
  });
  app.delete<{ Params: { slug: string } }>("/modules/:slug", async (req, reply) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    scope.registry.remove(req.params.slug);
    log(req, "module.delete", { actor: p.userId, target: `${scope.handle}/${req.params.slug}` });
    reply.code(204);
    return null;
  });
  const saveBody = z.object({
    definition: z.unknown(),
    counts: z.union([z.number().int().min(0), z.record(z.string(), z.number().int().min(0))]).optional(),
    prompt: z.string().max(20_000).optional(),
    aiMeta: z.record(z.string(), z.unknown()).optional(),
    replaceData: z.boolean().optional(),
    source: z.enum(["ai", "manual"]).optional(),
  });
  const save = (registry: ReturnType<typeof ctx.workspaces.scope>["registry"], raw: unknown, fixedSlug?: string) => {
    const body = parse(saveBody, raw);
    const input = body.definition as Record<string, unknown>;
    const def = checkModuleDef({ ...input, slug: fixedSlug ?? slugify(String(input?.slug ?? "")), source: body.source ?? (input?.source === "ai" ? "ai" : "manual") });
    const max = settings.num("ai.maxRecords");
    const counts = typeof body.counts === "number" ? Math.min(max, body.counts) : body.counts ? Object.fromEntries(Object.entries(body.counts).map(([k, v]) => [k, Math.min(max, v)])) : settings.num("ai.defaultRecords");
    return registry.save(def, { prompt: body.prompt, aiMeta: body.aiMeta, counts, replaceData: body.replaceData });
  };
  app.post("/modules", async (req, reply) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    const slug = slugify(String((req.body as { definition?: { slug?: string } })?.definition?.slug ?? ""));
    if (slug && scope.registry.list().some((m) => m.slug === slug)) throw conflict(`Já existe um módulo "${slug}". Escolha outro slug ou edite o existente.`);
    reply.code(201);
    return save(scope.registry, req.body);
  });
  app.put<{ Params: { slug: string } }>("/modules/:slug/definition", async (req) => {
    const { scope } = await requireOwnWorkspace(req, ctx);
    if (scope.registry.isBuiltin(req.params.slug)) throw badRequest("Demos são definidos no código.");
    scope.registry.getAny(req.params.slug);
    return save(scope.registry, req.body, req.params.slug);
  });

  // ---------- IA (com a chave de quem pede) ----------
  app.get("/ai/status", async (req) => {
    const p = await requireUser(req, ctx);
    return { ...ai.status(ai.readerFor(p.userId, p.role)), perHour: workspaces.quota(p.userId, "limits.aiGenerationsPerHour") };
  });
  app.post("/ai/test", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (req) => {
    const p = await requireUser(req, ctx);
    return { ok: true, message: await ai.test(ai.readerFor(p.userId, p.role)) };
  });
  app.post("/ai/generate", async (req) => {
    const { principal: p, scope } = await requireOwnWorkspace(req, ctx);
    const body = parse(z.object({ prompt: z.string().min(3).max(4000), history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(200_000) })).max(20).optional(), previousSlug: z.string().max(48).optional() }), req.body);
    // previousSlug só enxerga módulos do próprio workspace.
    const previous = body.previousSlug && !body.history?.length ? scope.registry.getAny(body.previousSlug) : undefined;
    const reader = ai.readerFor(p.userId, p.role);
    ai.provider(reader); // sem IA configurada, responde antes de gastar a cota
    ai.consume(p.userId, workspaces.quota(p.userId, "limits.aiGenerationsPerHour"));
    return ai.generate(reader, { prompt: body.prompt, history: body.history, previous, locale: scope.settings.str("data.locale") });
  });
}
