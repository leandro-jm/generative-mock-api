import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { buildApp, createContext } from "../src/app.ts";
import type { Env } from "../src/env.ts";
import type { AppContext } from "../src/context.ts";

export async function makeApp(envSource: NodeJS.ProcessEnv = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const dataDir = mkdtempSync(join(tmpdir(), "mock-api-test-"));
  const env: Env = { port: 0, host: "127.0.0.1", dataDir, appSecret: "segredo-de-teste", appSecretGenerated: false, setupToken: undefined, trustProxy: "loopback", logLevel: "error", production: false, webDist: join(dataDir, "sem-web") };
  const ctx = createContext(env, undefined, envSource);
  const app = await buildApp(ctx, { logger: false });
  await app.ready();
  return { app, ctx };
}

export const ADMIN = { name: "Admin Teste", email: "admin@teste.com", password: "senha-forte-123", handle: "equipe" };

/** Cookie de sessão devolvido por login/setup/cadastro. */
export function cookieOf(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === "mock_session" || x.name === "__Host-mock_session");
  if (!c) throw new Error(`sem cookie de sessão: ${res.statusCode} ${res.body}`);
  return `${c.name}=${c.value}`;
}

/** Faz o setup do admin (workspace "equipe") e devolve o cookie de sessão. */
export async function setupAdmin(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/admin-api/setup", payload: ADMIN });
  if (res.statusCode !== 200) throw new Error(`setup falhou: ${res.body}`);
  return cookieOf(res);
}

/** Instala demos no workspace de quem tem o cookie. */
export async function installDemos(app: FastifyInstance, cookie: string, slugs = ["rh", "filmes", "livros"]): Promise<void> {
  for (const slug of slugs) {
    const res = await app.inject({ method: "POST", url: "/admin-api/modules/install", headers: { cookie }, payload: { slug } });
    if (res.statusCode !== 201) throw new Error(`instalar ${slug} falhou: ${res.body}`);
  }
}

let ipCounter = 10;
/** IP diferente a cada chamada (o cadastro tem limite por IP). */
export const nextIp = () => `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

/** Abre o cadastro (se preciso) e cria uma conta; devolve o cookie e o handle. */
export async function signup(app: FastifyInstance, ctx: AppContext, input: { handle: string; email?: string; name?: string; password?: string }): Promise<{ cookie: string; handle: string; userId: string }> {
  if (ctx.settings.str("auth.signup") !== "open") ctx.settings.set("auth.signup", "open");
  const res = await app.inject({
    method: "POST",
    url: "/admin-api/signup",
    remoteAddress: nextIp(),
    payload: { name: input.name ?? `Pessoa ${input.handle}`, email: input.email ?? `${input.handle}@exemplo.com`, password: input.password ?? "uma-senha-boa-42", handle: input.handle },
  });
  if (res.statusCode !== 201) throw new Error(`cadastro falhou: ${res.body}`);
  return { cookie: cookieOf(res), handle: res.json().workspace.handle, userId: res.json().user.id };
}

export async function login(app: FastifyInstance, email: string, password: string, ip = nextIp()): Promise<LightMyRequestResponse> {
  return app.inject({ method: "POST", url: "/admin-api/login", remoteAddress: ip, payload: { email, password } });
}

export async function createKey(app: FastifyInstance, cookie: string, scopes: string[] = ["*"]): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie }, payload: { name: "teste", scopes } });
  if (res.statusCode !== 201) throw new Error(`api key falhou: ${res.body}`);
  return res.json().secret;
}
