import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "./env.ts";
import type { AppContext } from "./context.ts";
import { openDb, type Db } from "./db/index.ts";
import { SettingsService } from "./settings/service.ts";
import { UsersService } from "./auth/users.ts";
import { SessionsService } from "./auth/sessions.ts";
import { ApiKeysService } from "./auth/api-keys.ts";
import { JwtService } from "./auth/jwt.ts";
import { InvitesService } from "./auth/invites.ts";
import { AccountsService } from "./auth/accounts.ts";
import { LoginThrottle } from "./auth/throttle.ts";
import { AuditService } from "./audit/service.ts";
import { WorkspacesService } from "./workspaces/service.ts";
import { engineRoutes } from "./engine/routes.ts";
import { authRoutes } from "./engine/auth-routes.ts";
import { openapiRoutes } from "./openapi/routes.ts";
import { adminRoutes } from "./admin/routes.ts";
import { AiService } from "./ai/service.ts";
import { BUILTIN_MODULES } from "./modules/registry.ts";
import { checkCsrf, corsFor } from "./security/origins.ts";
import { HttpError, problem, statusTitle } from "./lib/errors.ts";

export const redactUrl = (url: string) => url.replace(/inv_[A-Za-z0-9_-]+/g, "inv_[redacted]");

export function createContext(env: Env, db: Db = openDb(env.dataDir), envSource: NodeJS.ProcessEnv = process.env): AppContext {
  const settings = new SettingsService(db, env.appSecret, envSource);
  const users = new UsersService(db);
  const workspaces = new WorkspacesService(db, settings, BUILTIN_MODULES);
  const invites = new InvitesService(db);
  return {
    env,
    db,
    settings,
    users,
    sessions: new SessionsService(db),
    apiKeys: new ApiKeysService(db),
    jwt: new JwtService(env.appSecret),
    invites,
    accounts: new AccountsService(db, { users, workspaces, invites, settings }),
    throttle: new LoginThrottle(settings),
    audit: new AuditService(db),
    workspaces,
    ai: new AiService(settings),
  };
}

export async function buildApp(ctx: AppContext, opts: { logger?: boolean | object } = {}): Promise<FastifyInstance> {
  const { env, settings } = ctx;
  // Tokens de convite aparecem na URL (/convite/<token>, /invites/<token>/check): não vão para o log.
  const logger = opts.logger === false ? false : { ...(typeof opts.logger === "object" ? opts.logger : { level: env.logLevel }), serializers: { req: (req: { method: string; url: string; ip?: string; host?: string }) => ({ method: req.method, url: redactUrl(req.url), host: req.host, remoteAddress: req.ip }) } };
  const app = Fastify({
    logger,
    // Número = quantos saltos confiar. O Fastify recusa contagem pura (não confia em X-Forwarded-Proto), então
    // vira função; lista de redes/IPs vai direto para o proxy-addr.
    trustProxy: typeof env.trustProxy === "number" ? ((n) => (_addr: string, hop: number) => hop < n)(env.trustProxy) : env.trustProxy,
    bodyLimit: 2 * 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  });

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).type("application/problem+json").send(problem(err.status, err.title, err.message, req.url, err.extra));
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    const detail = status >= 500 ? "Erro inesperado no servidor." : err.message;
    return reply.code(status).type("application/problem+json").send(problem(status, statusTitle(status), detail, req.url));
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/") || req.url.startsWith("/admin-api/") || req.url.startsWith("/openapi") || req.url.startsWith("/w/")) {
      return reply.code(404).type("application/problem+json").send(problem(404, "Não encontrado", `Rota ${req.method} ${req.url.split("?")[0]} não existe. Veja /docs.`, req.url));
    }
    // SPA: qualquer outra rota devolve o index.html do painel.
    const index = join(env.webDist, "index.html");
    if (req.method === "GET" && existsSync(index)) return reply.type("text/html; charset=utf-8").sendFile("index.html", env.webDist);
    return reply.code(404).send("Painel não construído. Rode pnpm build ou use o Vite em dev.");
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "blob:", "https://tile.openstreetmap.org", "https://*.tile.openstreetmap.org"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "data:"],
        // O HTTPS fica a cargo do proxy (Traefik); forçar upgrade quebraria o acesso por http local.
        upgradeInsecureRequests: null,
      },
    },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false,
  });
  // CORS por requisição: o painel usa cookie (com credenciais); outras origens só com API key/token.
  await app.register(cors, {
    delegator: (req, cb) => {
      const { origin, credentials } = corsFor(req, settings);
      cb(null, { origin, credentials, exposedHeaders: ["Link", "X-Total-Count", "Location", "X-Mock-Delay-Applied", "Deprecation"], maxAge: 600 });
    },
  });
  await app.register(cookie);
  // Depois do cookie (precisa dele) e antes de qualquer rota.
  app.addHook("onRequest", async (req) => checkCsrf(req, settings));
  // Rate limit só onde a rota pedir (login, cadastro, token); as APIs mockadas têm o próprio, configurável.
  await app.register(rateLimit, { global: false });

  app.get("/health/live", async () => ({ status: "ok" }));
  app.get("/health", async (_req, reply) => {
    try {
      ctx.db.prepare("SELECT 1").get();
      return { status: "ok", modules: ctx.workspaces.enabledModules(), uptime: Math.round(process.uptime()) };
    } catch {
      return reply.code(503).send({ status: "error" });
    }
  });

  // /api/v1/auth/* e o catálogo; as APIs de cada workspace em /api/v1/w/:handle; as antigas (sem workspace) em /api/v1.
  await app.register((api, _o, done) => void authRoutes(api, ctx).then(() => done(), done), { prefix: "/api/v1" });
  await app.register((api, _o, done) => void engineRoutes(api, ctx, "workspace").then(() => done(), done), { prefix: "/api/v1/w/:handle" });
  await app.register((api, _o, done) => void engineRoutes(api, ctx, "legacy").then(() => done(), done), { prefix: "/api/v1" });
  await app.register((admin, _o, done) => void adminRoutes(admin, ctx).then(() => done(), done), { prefix: "/admin-api" });
  await app.register((docs, _o, done) => void openapiRoutes(docs, ctx).then(() => done(), done));

  if (existsSync(env.webDist)) {
    await app.register(fastifyStatic, { root: env.webDist, prefix: "/", wildcard: false, maxAge: "1h", decorateReply: true });
  } else {
    app.decorateReply("sendFile", function () {
      return this.code(404).send("Painel não construído.");
    });
  }
  return app as unknown as FastifyInstance;
}
