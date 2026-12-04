// Cadastro, convites, handles, senhas e quem pode o quê.
import { beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../src/context.ts";
import { ADMIN, cookieOf, createKey, installDemos, login, makeApp, nextIp, setupAdmin, signup } from "./helpers.ts";

let app: FastifyInstance;
let ctx: AppContext;
let admin: string;

beforeAll(async () => {
  ({ app, ctx } = await makeApp());
  admin = await setupAdmin(app);
});

const signupReq = (payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/admin-api/signup", remoteAddress: nextIp(), payload: { name: "Fulana", password: "uma-senha-boa-42", ...payload } });
const invite = async (payload: Record<string, unknown> = {}) => {
  const res = await app.inject({ method: "POST", url: "/admin-api/invites", headers: { cookie: admin }, payload });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { invite: { id: string }; token: string; url: string };
};

describe("modos de cadastro", () => {
  it("fechado por padrão", async () => {
    expect(ctx.settings.str("auth.signup")).toBe("closed");
    expect((await app.inject({ url: "/admin-api/setup/status" })).json().signup).toBe("closed");
    expect((await signupReq({ email: "x@exemplo.com", handle: "xis" })).statusCode).toBe(403);
  });
  it("aberto: cria conta com workspace e sessão", async () => {
    ctx.settings.set("auth.signup", "open");
    const res = await signupReq({ email: "Livre@Exemplo.com", handle: "Livre" });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().user.role).toBe("user");
    expect(res.json().user.email).toBe("livre@exemplo.com");
    expect(res.json().workspace.handle).toBe("livre");
    expect(res.json().workspace.apiBase).toBe("/api/v1/w/livre");
    const me = await app.inject({ url: "/admin-api/me", headers: { cookie: cookieOf(res) } });
    expect(me.json().workspace.handle).toBe("livre");
  });
  it("sem handle, sugere a partir do e-mail", async () => {
    const res = await signupReq({ email: "maria.silva@exemplo.com" });
    expect(res.json().workspace.handle).toBe("maria-silva");
  });
  it("e-mail repetido: mensagem genérica, sem confirmar que existe", async () => {
    const res = await signupReq({ email: "livre@exemplo.com", handle: "outro-livre" });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).not.toContain("e-mail");
  });
  it("handle inválido, reservado ou em uso", async () => {
    expect((await signupReq({ email: "h1@exemplo.com", handle: "admin" })).statusCode).toBe(400);
    expect((await signupReq({ email: "h2@exemplo.com", handle: "a" })).statusCode).toBe(400);
    expect((await signupReq({ email: "h3@exemplo.com", handle: "-ruim" })).statusCode).toBe(400);
    expect((await signupReq({ email: "h4@exemplo.com", handle: "com espaço" })).statusCode).toBe(400);
    expect((await signupReq({ email: "h5@exemplo.com", handle: "livre" })).statusCode).toBe(409);
    expect((await signupReq({ email: "h6@exemplo.com", handle: "LIVRE" })).statusCode).toBe(409);
  });
  it("senha fraca, comum, curta demais, longa demais ou com o e-mail", async () => {
    expect((await signupReq({ email: "s1@exemplo.com", password: "curta" })).statusCode).toBe(400);
    expect((await signupReq({ email: "s2@exemplo.com", password: "1234567890" })).statusCode).toBe(400);
    expect((await signupReq({ email: "s3@exemplo.com", password: "x".repeat(300) })).statusCode).toBe(400);
    expect((await signupReq({ email: "joaozinho@exemplo.com", password: "joaozinho-2026" })).statusCode).toBe(400);
  });
  it("limite de cadastros por IP", async () => {
    const ip = "203.0.113.9";
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({ method: "POST", url: "/admin-api/signup", remoteAddress: ip, payload: { name: "Spam", email: `spam${i}@exemplo.com`, password: "uma-senha-boa-42" } });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 5).every((c) => c === 201)).toBe(true);
    expect(codes[5]).toBe(429);
  });
});

describe("convites", () => {
  beforeAll(() => ctx.settings.set("auth.signup", "invite"));

  it("só admin cria convites", async () => {
    const user = cookieOf(await login(app, "livre@exemplo.com", "uma-senha-boa-42"));
    expect((await app.inject({ method: "POST", url: "/admin-api/invites", headers: { cookie: user }, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ url: "/admin-api/invites", headers: { cookie: user } })).statusCode).toBe(403);
  });
  it("sem convite não cadastra; com convite, uma vez só", async () => {
    expect((await signupReq({ email: "conv@exemplo.com" })).statusCode).toBe(403);
    const { token, url } = await invite();
    expect(url).toContain(`/convite/${token}`);
    expect((await app.inject({ url: `/admin-api/invites/${token}/check` })).json().valid).toBe(true);
    const ok = await signupReq({ email: "conv@exemplo.com", inviteToken: token });
    expect(ok.statusCode, ok.body).toBe(201);
    expect((await app.inject({ url: `/admin-api/invites/${token}/check` })).json().valid).toBe(false);
    expect((await signupReq({ email: "conv2@exemplo.com", inviteToken: token })).statusCode).toBe(403);
    // o banco guarda só o hash
    expect(JSON.stringify(ctx.db.prepare("SELECT * FROM invites").all())).not.toContain(token);
  });
  it("convite expirado ou revogado não vale", async () => {
    const expired = await invite();
    ctx.db.prepare("UPDATE invites SET expires_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), expired.invite.id);
    expect((await signupReq({ email: "exp@exemplo.com", inviteToken: expired.token })).statusCode).toBe(403);
    const revoked = await invite();
    expect((await app.inject({ method: "POST", url: `/admin-api/invites/${revoked.invite.id}/revoke`, headers: { cookie: admin } })).statusCode).toBe(200);
    expect((await signupReq({ email: "rev@exemplo.com", inviteToken: revoked.token })).statusCode).toBe(403);
    expect((await signupReq({ email: "lixo@exemplo.com", inviteToken: "inv_inventado" })).statusCode).toBe(403);
  });
  it("convite preso a um e-mail e com papel", async () => {
    const { token } = await invite({ email: "alvo@exemplo.com", role: "admin" });
    expect((await signupReq({ email: "outro@exemplo.com", inviteToken: token })).statusCode).toBe(403);
    const ok = await signupReq({ email: "ALVO@exemplo.com", inviteToken: token });
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json().user.role).toBe("admin");
  });
  it("dois cadastros simultâneos com o mesmo convite: só um passa", async () => {
    const { token } = await invite();
    const [r1, r2] = await Promise.all([signupReq({ email: "par1@exemplo.com", inviteToken: token }), signupReq({ email: "par2@exemplo.com", inviteToken: token })]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 403]);
  });
  it("cadastro aberto também aceita convite (e consome)", async () => {
    ctx.settings.set("auth.signup", "open");
    const { token } = await invite();
    expect((await signupReq({ email: "aberto-conv@exemplo.com", inviteToken: token })).statusCode).toBe(201);
    expect((await app.inject({ url: `/admin-api/invites/${token}/check` })).json().valid).toBe(false);
    ctx.settings.set("auth.signup", "invite");
  });
});

describe("conta", () => {
  it("trocar a senha exige a atual, derruba outras sessões e mantém esta", async () => {
    const s1 = cookieOf(await login(app, "conv@exemplo.com", "uma-senha-boa-42"));
    const s2 = cookieOf(await login(app, "conv@exemplo.com", "uma-senha-boa-42"));
    expect((await app.inject({ method: "PATCH", url: "/admin-api/me", headers: { cookie: s1 }, payload: { currentPassword: "errada-errada", password: "nova-senha-boa-7" } })).statusCode).toBe(400);
    const ok = await app.inject({ method: "PATCH", url: "/admin-api/me", headers: { cookie: s1 }, payload: { currentPassword: "uma-senha-boa-42", password: "nova-senha-boa-7" } });
    expect(ok.statusCode, ok.body).toBe(200);
    const s1b = cookieOf(ok);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: s2 } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: s1 } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: s1b } })).statusCode).toBe(200);
  });
  it("reset de senha pelo admin derruba as sessões do usuário", async () => {
    const res = await login(app, "par1@exemplo.com", "uma-senha-boa-42");
    const user = res.statusCode === 200 ? res : await login(app, "par2@exemplo.com", "uma-senha-boa-42");
    const cookie = cookieOf(user);
    const id = user.json().user.id;
    const reset = await app.inject({ method: "PATCH", url: `/admin-api/users/${id}`, headers: { cookie: admin }, payload: { password: "definida-pelo-admin-1" } });
    expect(reset.statusCode, reset.body).toBe(200);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie } })).statusCode).toBe(401);
  });
  it("admin troca o handle de um workspace", async () => {
    const id = (await login(app, "maria.silva@exemplo.com", "uma-senha-boa-42")).json().user.id;
    const res = await app.inject({ method: "PATCH", url: `/admin-api/users/${id}`, headers: { cookie: admin }, payload: { handle: "maria" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().handle).toBe("maria");
    expect(ctx.workspaces.byHandle("maria-silva")).toBeUndefined();
  });
  it("auditoria registra cadastro, login e convites (só admin lê)", async () => {
    const res = await app.inject({ url: "/admin-api/audit", headers: { cookie: admin } });
    const actions = new Set(res.json().data.map((e: { action: string }) => e.action));
    for (const a of ["setup", "signup", "signup.invite", "invite.create", "invite.revoke", "login", "password.change", "user.password_reset"]) expect(actions.has(a), a).toBe(true);
    const user = cookieOf(await login(app, "livre@exemplo.com", "uma-senha-boa-42"));
    expect((await app.inject({ url: "/admin-api/audit", headers: { cookie: user } })).statusCode).toBe(403);
  });
});

describe("excluir a própria conta", () => {
  const del = (cookie: string, payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
    app.inject({ method: "DELETE", url: "/admin-api/me", headers: { cookie, ...headers }, payload });

  it("pede o handle digitado e a senha atual", async () => {
    const { cookie } = await signup(app, ctx, { handle: "confere" });
    const wrongConfirm = await del(cookie, { password: "uma-senha-boa-42", confirm: "outro" });
    expect(wrongConfirm.statusCode).toBe(400);
    expect(wrongConfirm.json().errors[0].field).toBe("confirm");
    const wrongPassword = await del(cookie, { password: "errada-errada-1", confirm: "@confere" });
    expect(wrongPassword.statusCode).toBe(400);
    expect(wrongPassword.json().errors[0].field).toBe("password");
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie } })).statusCode).toBe(200);
  });

  it("só pela tela: API key não exclui a conta", async () => {
    const { cookie } = await signup(app, ctx, { handle: "so-tela" });
    const key = await createKey(app, cookie);
    const res = await app.inject({ method: "DELETE", url: "/admin-api/me", headers: { "x-api-key": key }, payload: { password: "uma-senha-boa-42", confirm: "so-tela" } });
    expect(res.statusCode).toBe(401);
    expect(ctx.workspaces.byHandle("so-tela")).toBeDefined();
  });

  it("senha errada repetida bloqueia por um tempo", async () => {
    const { cookie } = await signup(app, ctx, { handle: "chuta-senha" });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await del(cookie, { password: `chute-${i}-errado`, confirm: "chuta-senha" })).statusCode);
    expect(codes.slice(0, 5)).toEqual([400, 400, 400, 400, 400]);
    expect(codes[5]).toBe(429);
    // Nem a senha certa passa enquanto está bloqueado.
    expect((await del(cookie, { password: "uma-senha-boa-42", confirm: "chuta-senha" })).statusCode).toBe(429);
  });

  it("apaga workspace, dados, chaves, tokens e sessões; o handle fica em quarentena e o e-mail fica livre", async () => {
    const { cookie, userId } = await signup(app, ctx, { handle: "vai-embora", email: "embora@exemplo.com" });
    await installDemos(app, cookie, ["filmes"]);
    const key = await createKey(app, cookie);
    const jwt = (await app.inject({ method: "POST", url: "/api/v1/auth/token", payload: { apiKey: key } })).json().access_token as string;
    const other = await login(app, "embora@exemplo.com", "uma-senha-boa-42");
    const wsId = ctx.workspaces.byHandle("vai-embora")!.id;
    expect((await app.inject({ url: "/api/v1/w/vai-embora/filmes/filmes", headers: { "x-api-key": key } })).statusCode).toBe(200);

    const res = await del(cookie, { password: "uma-senha-boa-42", confirm: "@Vai-Embora" });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.cookies.some((c) => c.name.endsWith("mock_session") && !c.value)).toBe(true);

    expect(ctx.users.get(userId)).toBeUndefined();
    expect(ctx.workspaces.byHandle("vai-embora")).toBeUndefined();
    for (const t of ["modules", "records", "plans", "api_keys"]) {
      expect((ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE workspace_id = ?`).get(wsId) as { n: number }).n, t).toBe(0);
    }
    expect((ctx.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(userId) as { n: number }).n).toBe(0);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: cookieOf(other) } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { "x-api-key": key } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/v1/w/vai-embora/filmes/filmes" })).statusCode).toBe(404);

    // Ninguém assume o endereço antigo; o e-mail pode criar outra conta.
    const sameHandle = await app.inject({ method: "POST", url: "/admin-api/signup", remoteAddress: nextIp(), payload: { name: "Outra", email: "outra@exemplo.com", password: "uma-senha-boa-42", handle: "vai-embora" } });
    expect(sameHandle.statusCode).toBe(409);
    expect((await signup(app, ctx, { handle: "voltou", email: "embora@exemplo.com" })).handle).toBe("voltou");

    const entry = (await app.inject({ url: "/admin-api/audit?action=account", headers: { cookie: admin } })).json().data[0];
    expect(entry.action).toBe("account.delete");
    expect(entry.meta).toEqual({ email: "embora@exemplo.com", handle: "vai-embora" });
  });

  it("é atômico: se a quarentena do handle falhar, a conta continua inteira", async () => {
    const { cookie, userId } = await signup(app, ctx, { handle: "meio-termo" });
    const retire = ctx.workspaces.retire;
    ctx.workspaces.retire = () => {
      throw new Error("falha simulada");
    };
    try {
      expect((await del(cookie, { password: "uma-senha-boa-42", confirm: "meio-termo" })).statusCode).toBe(500);
    } finally {
      ctx.workspaces.retire = retire;
    }
    expect(ctx.users.get(userId)).toBeDefined();
    expect(ctx.workspaces.byHandle("meio-termo")).toBeDefined();
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie } })).statusCode).toBe(200);
  });

  it("o único admin não pode se excluir; com outro admin, pode", async () => {
    // Instância limpa: aqui em cima já existem outros admins.
    const fresh = await makeApp();
    const solo = await setupAdmin(fresh.app);
    const payload = { password: ADMIN.password, confirm: ADMIN.handle };
    const res = await fresh.app.inject({ method: "DELETE", url: "/admin-api/me", headers: { cookie: solo }, payload });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toContain("único admin");
    await fresh.app.inject({ method: "POST", url: "/admin-api/users", headers: { cookie: solo }, payload: { name: "Outro Admin", email: "outro@teste.com", password: "uma-senha-boa-42", role: "admin" } });
    expect((await fresh.app.inject({ method: "DELETE", url: "/admin-api/me", headers: { cookie: solo }, payload })).statusCode).toBe(204);
    // O admin mais antigo saiu: as rotas legadas passam para o próximo.
    expect(fresh.ctx.workspaces.legacy()?.handle).toBe("outro");
    await fresh.app.close();
  });
});

describe("filtros da auditoria", () => {
  const audit = async (qs: string) => {
    const res = await app.inject({ url: `/admin-api/audit${qs}`, headers: { cookie: admin } });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as { data: { id: number; action: string; actor_email: string | null; target_email: string | null }[]; next: number | null };
  };

  it("por categoria pega o evento e as variações", async () => {
    await login(app, "livre@exemplo.com", "senha-errada-123");
    const { data } = await audit("?action=login");
    expect(data.length).toBeGreaterThan(0);
    expect(data.every((e) => e.action === "login" || e.action.startsWith("login."))).toBe(true);
    expect(data.some((e) => e.action === "login.fail")).toBe(true);
  });

  it("busca pelo e-mail de quem fez ou de quem sofreu a ação", async () => {
    const { data } = await audit("?q=LIVRE@exemplo");
    expect(data.length).toBeGreaterThan(0);
    expect(data.every((e) => JSON.stringify(e).toLowerCase().includes("livre@exemplo"))).toBe(true);
    // Curingas do LIKE são texto.
    expect((await audit("?q=%25")).data).toEqual([]);
  });

  it("pagina pelo cursor", async () => {
    const first = await audit("?limit=2");
    expect(first.data).toHaveLength(2);
    expect(first.next).toBe(first.data[1].id);
    const second = await audit(`?limit=2&before=${first.next}`);
    expect(second.data[0].id).toBeLessThan(first.data[1].id);
  });

  it("rejeita filtro inválido", async () => {
    expect((await app.inject({ url: "/admin-api/audit?action=x%27%20OR%201=1", headers: { cookie: admin } })).statusCode).toBe(400);
    expect((await app.inject({ url: "/admin-api/audit?limit=9999", headers: { cookie: admin } })).statusCode).toBe(400);
  });
});
