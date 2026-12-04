// /api/v1/auth/* (credenciais de quem consome as APIs) e o catálogo da instância.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { resolvePrincipal } from "../auth/guard.ts";
import { MAX_PASSWORD } from "../auth/password-policy.ts";
import { HttpError, badRequest } from "../lib/errors.ts";
import { baseUrl } from "../lib/http.ts";
import { apiPrefixOf } from "../workspaces/service.ts";

/** Resposta única para falha de login: não diz se o e-mail existe nem se está bloqueado por tentativas. */
export const LOGIN_FAILED = "E-mail ou senha inválidos.";

export async function authRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { settings } = ctx;

  const tokenBody = z.union([z.object({ email: z.email().max(254), password: z.string().max(MAX_PASSWORD) }), z.object({ apiKey: z.string().max(200) })]);
  // Limite por IP próprio desta rota (o das APIs mockadas conta por credencial validada).
  app.post("/auth/token", { config: { rateLimit: { max: 10, timeWindow: 60_000, keyGenerator: (req) => req.ip } } }, async (req) => {
    const body = tokenBody.safeParse(req.body);
    if (!body.success) throw badRequest('Envie { "email", "password" } ou { "apiKey" }.');
    const ttl = settings.num("auth.jwtTtlMinutes");
    const workspaceOf = (wsId: string) => {
      const ws = ctx.workspaces.get(wsId);
      return ws ? { handle: ws.handle, url: `${baseUrl(req, settings)}${apiPrefixOf(ws.handle)}` } : null;
    };
    if ("apiKey" in body.data) {
      const hit = ctx.apiKeys.verify(body.data.apiKey);
      if (!hit) throw new HttpError(401, "Não autenticado", "API key inválida.");
      const token = await ctx.jwt.sign({ sub: hit.key.user_id, scopes: hit.key.scopes, name: hit.key.name, kid: hit.key.id, ws: hit.key.workspace_id }, ttl);
      return { access_token: token, token_type: "Bearer", expires_in: ttl * 60, scopes: hit.key.scopes, workspace: workspaceOf(hit.key.workspace_id) };
    }
    const { email, password } = body.data;
    if (ctx.throttle.lockedFor(email, req.ip) > 0) throw new HttpError(401, "Não autenticado", LOGIN_FAILED);
    const user = await ctx.users.authenticate(email, password);
    if (!user) {
      ctx.throttle.fail(email, req.ip);
      throw new HttpError(401, "Não autenticado", LOGIN_FAILED);
    }
    ctx.throttle.succeed(email, req.ip);
    const ws = ctx.workspaces.byOwner(user.id);
    if (!ws) throw new HttpError(403, "Acesso negado", "Sua conta não tem workspace.");
    const scopes = ["*"];
    const token = await ctx.jwt.sign({ sub: user.id, scopes, name: user.name, ws: ws.id }, ttl);
    return { access_token: token, token_type: "Bearer", expires_in: ttl * 60, scopes, workspace: workspaceOf(ws.id) };
  });

  app.get("/auth/me", async (req) => {
    const p = await resolvePrincipal(req, ctx);
    const ws = p.workspaceId ? ctx.workspaces.get(p.workspaceId) : undefined;
    return { kind: p.kind, name: p.name ?? null, role: p.role ?? null, scopes: p.scopes, workspace: ws ? { handle: ws.handle, url: `${baseUrl(req, settings)}${apiPrefixOf(ws.handle)}` } : null };
  });

  // Catálogo da instância: não lista módulos (cada workspace tem o seu); com credencial, aponta o workspace.
  app.get("/", async (req) => {
    const b = baseUrl(req, settings);
    const p = await resolvePrincipal(req, ctx);
    const ws = p.workspaceId ? ctx.workspaces.get(p.workspaceId) : undefined;
    return {
      name: settings.str("general.appName"),
      token: `${b}/api/v1/auth/token`,
      workspaces: `${b}/api/v1/w/{handle}`,
      headers: ["X-API-Key: mk_...", "Authorization: Bearer <jwt>"],
      ...(ws ? { workspace: { handle: ws.handle, url: `${b}${apiPrefixOf(ws.handle)}`, docs: `${b}/w/${ws.handle}/docs`, openapi: `${b}/w/${ws.handle}/openapi.json` } } : {}),
    };
  });
}
