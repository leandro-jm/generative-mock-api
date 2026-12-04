import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppContext } from "../context.ts";
import { forbidden, unauthorized } from "../lib/errors.ts";
import type { WorkspaceScope } from "../workspaces/service.ts";
import { sessionToken } from "./sessions.ts";
import { ROLE_SCOPES, hasScope, type Principal, type Role } from "./types.ts";

declare module "fastify" {
  interface FastifyRequest {
    principal?: Principal;
    /** Workspace da rota (/api/v1/w/:handle ou o legado). */
    ws?: WorkspaceScope;
  }
  interface FastifyContextConfig {
    /** none: rota pública; image: pública se auth.publicImages do workspace. */
    auth?: "none" | "image";
    mode?: "read" | "write";
    module?: string;
  }
}

const ANON: Principal = { kind: "anonymous", scopes: [] };

/** Descobre quem chama: X-API-Key, Bearer (JWT ou chave mk_) ou cookie de sessão da tela. */
export async function resolvePrincipal(req: FastifyRequest, ctx: AppContext): Promise<Principal> {
  if (req.principal) return req.principal;
  let p: Principal = ANON;
  const apiKey = (req.headers["x-api-key"] as string | undefined)?.trim();
  const auth = req.headers.authorization;
  const bearer = auth?.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : undefined;
  const keySecret = apiKey ?? (bearer?.startsWith("mk_") ? bearer : undefined);
  if (keySecret) {
    const hit = ctx.apiKeys.verify(keySecret);
    if (!hit) throw unauthorized("API key inválida, revogada ou expirada.");
    p = { kind: "apiKey", userId: hit.key.user_id, role: hit.userRole as Role, name: hit.key.name, scopes: hit.key.scopes, keyId: hit.key.id, workspaceId: hit.key.workspace_id };
  } else if (bearer) {
    const claims = await ctx.jwt.verify(bearer);
    if (!claims) throw unauthorized("Token inválido ou expirado. Gere outro em POST /api/v1/auth/token.");
    const user = ctx.users.get(claims.sub);
    if (!user?.active) throw unauthorized("Usuário do token não existe mais ou está inativo.");
    // Trocar a senha invalida os tokens emitidos antes (como já acontece com as sessões).
    if (user.password_changed_at && (claims.iat ?? 0) < Math.floor(Date.parse(user.password_changed_at) / 1000)) throw unauthorized("A senha mudou depois que este token foi emitido. Gere outro em POST /api/v1/auth/token.");
    // Token emitido a partir de uma API key morre junto com ela.
    if (claims.kid && !ctx.apiKeys.isActive(claims.kid)) throw unauthorized("A API key que gerou este token foi revogada ou expirou.");
    const workspaceId = claims.ws ?? ctx.workspaces.byOwner(user.id)?.id;
    p = { kind: "jwt", userId: user.id, role: user.role, name: user.name, scopes: claims.scopes, keyId: claims.kid, workspaceId };
  } else {
    const token = sessionToken(req);
    const userId = token ? ctx.sessions.resolve(token) : undefined;
    const user = userId ? ctx.users.get(userId) : undefined;
    if (user?.active) p = { kind: "session", userId: user.id, role: user.role, name: user.name, scopes: ROLE_SCOPES[user.role], workspaceId: ctx.workspaces.byOwner(user.id)?.id };
  }
  req.principal = p;
  return p;
}

/** O workspace aceita esta operação sem credencial (workspace.publicAccess). */
function publicAllows(ws: WorkspaceScope, mode: "read" | "write"): boolean {
  const access = ws.settings.str("workspace.publicAccess");
  return access === "write" || (access === "read" && mode === "read");
}

/**
 * Exige acesso ao módulo de um workspace (APIs mockadas). A credencial só vale no workspace do dono,
 * inclusive para admins; sem credencial, só se o workspace for público para esta operação.
 */
export async function authorizeWorkspace(req: FastifyRequest, ctx: AppContext, ws: WorkspaceScope, module: string, mode: "read" | "write"): Promise<Principal> {
  const p = await resolvePrincipal(req, ctx);
  if (p.kind === "anonymous") {
    if (publicAllows(ws, mode)) return { ...p, scopes: ["*"] };
    throw unauthorized();
  }
  if (p.workspaceId !== ws.id) {
    if (publicAllows(ws, mode)) return { kind: "anonymous", scopes: ["*"] };
    throw forbidden("Esta credencial pertence a outro workspace. Use uma API key criada pelo dono deste workspace.");
  }
  if (!hasScope(p.scopes, module, mode)) throw forbidden(`Falta o scope ${module}:${mode} (a credencial tem: ${p.scopes.join(", ") || "nenhum"}).`);
  return p;
}

/**
 * Exige usuário logado na tela (sessão), opcionalmente com papel mínimo. API key e JWT não servem aqui:
 * os scopes deles valem para as APIs mockadas, não para administrar a conta.
 */
export async function requireUser(req: FastifyRequest, ctx: AppContext, roles?: Role[]): Promise<Principal & { userId: string; role: Role }> {
  const p = await resolvePrincipal(req, ctx);
  if (p.kind !== "session" || !p.userId || !p.role) throw unauthorized("Entre na tela para continuar.");
  if (roles && !roles.includes(p.role)) throw forbidden(`Precisa do papel ${roles.join(" ou ")}.`);
  return p as Principal & { userId: string; role: Role };
}

/** Usuário logado e o próprio workspace. O workspace vem sempre da sessão, nunca de um parâmetro do cliente. */
export async function requireOwnWorkspace(req: FastifyRequest, ctx: AppContext, roles?: Role[]): Promise<{ principal: Principal & { userId: string; role: Role }; scope: WorkspaceScope }> {
  const principal = await requireUser(req, ctx, roles);
  const ws = ctx.workspaces.byOwner(principal.userId);
  if (!ws) throw forbidden("Sua conta não tem workspace.");
  return { principal, scope: ctx.workspaces.scope(ws) };
}

export type Reply = FastifyReply;
