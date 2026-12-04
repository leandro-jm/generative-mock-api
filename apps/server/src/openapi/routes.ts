// Spec OpenAPI e Swagger UI de cada workspace (/w/:handle/...). As rotas globais antigas redirecionam.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import fastifyStatic from "@fastify/static";
import YAML from "yaml";
import type { AppContext } from "../context.ts";
import { resolvePrincipal } from "../auth/guard.ts";
import { forbidden, notFound, unauthorized } from "../lib/errors.ts";
import { baseUrl } from "../lib/http.ts";
import { escapeXml } from "../lib/util.ts";
import type { WorkspaceScope } from "../workspaces/service.ts";
import { buildOpenApi } from "./builder.ts";

const swaggerDir = dirname(createRequire(import.meta.url).resolve("swagger-ui-dist/package.json"));
const MODULE_RE = /^[a-z0-9-]+$/;

export async function openapiRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const cache = new Map<string, Record<string, unknown>>();

  const workspace = (handle: string): WorkspaceScope => {
    const ws = ctx.workspaces.byHandle(handle);
    if (!ws) throw notFound(`Workspace "${handle}" não existe.`);
    return ctx.workspaces.scope(ws, false);
  };

  const spec = (req: FastifyRequest, ws: WorkspaceScope, only?: string) => {
    const b = baseUrl(req, ctx.settings);
    // A spec depende dos módulos (revision, única entre workspaces), dos exemplos (dados) e de algumas configurações.
    const key = [ws.id, ws.registry.revision, b, only ?? "*", ctx.settings.str("general.appName"), ws.settings.bool("auth.publicImages")].join("|");
    let doc = cache.get(key);
    if (!doc) {
      if (cache.size > 200) cache.clear();
      if (only) ws.registry.get(only);
      doc = buildOpenApi({ modules: ws.registry.enabled(), builtins: new Map(ctx.workspaces.allBuiltins().map((x) => [x.def.slug, x])), store: ws.store, settings: ws.settings, baseUrl: b, apiPrefix: ws.apiPrefix, only });
      cache.set(key, doc);
    }
    return doc;
  };

  /** Docs privadas: só o dono (sessão, API key ou token do workspace). */
  const guard = async (req: FastifyRequest, ws: WorkspaceScope) => {
    if (ws.settings.bool("auth.publicDocs")) return;
    const p = await resolvePrincipal(req, ctx);
    if (p.kind === "anonymous") throw unauthorized("A documentação deste workspace é privada. Entre na tela ou envie uma credencial do workspace.");
    if (p.workspaceId !== ws.id) throw forbidden("A documentação deste workspace é privada.");
  };
  /** Workspace da rota, já autorizado (e então guardado no cache). */
  const open = async (req: FastifyRequest, handle: string) => {
    const ws = workspace(handle);
    await guard(req, ws);
    ctx.workspaces.remember(ws);
    return ws;
  };

  const yaml = (reply: FastifyReply, doc: unknown) => reply.type("application/yaml; charset=utf-8").send(YAML.stringify(doc, { aliasDuplicateObjects: false }));

  app.get<{ Params: { handle: string } }>("/w/:handle/openapi.json", async (req) => {
    const ws = await open(req, req.params.handle);
    return spec(req, ws);
  });
  app.get<{ Params: { handle: string } }>("/w/:handle/openapi.yaml", async (req, reply) => {
    const ws = await open(req, req.params.handle);
    return yaml(reply, spec(req, ws));
  });
  app.get<{ Params: { handle: string; file: string } }>("/w/:handle/openapi/:file", async (req, reply) => {
    const ws = await open(req, req.params.handle);
    const m = /^([a-z0-9-]+)\.(json|yaml)$/.exec(req.params.file);
    if (!m) throw notFound("Use /w/<handle>/openapi/<módulo>.json ou .yaml");
    const doc = spec(req, ws, m[1]);
    return m[2] === "json" ? doc : yaml(reply, doc);
  });

  await app.register(fastifyStatic, { root: swaggerDir, prefix: "/docs/assets/", decorateReply: false, index: false });

  app.get<{ Params: { handle: string }; Querystring: { module?: string } }>("/w/:handle/docs", async (req, reply) => {
    const ws = await open(req, req.params.handle);
    const module = MODULE_RE.test(req.query.module ?? "") ? req.query.module : "";
    const title = escapeXml(`${ctx.settings.str("general.appName")} · @${ws.handle} · Documentação`);
    reply.type("text/html; charset=utf-8");
    return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/docs/assets/swagger-ui.css">
<style>body{margin:0}.topbar{display:none}.back{font:14px system-ui;padding:10px 16px;background:#0f172a}.back a{color:#93c5fd;text-decoration:none}</style>
</head><body><div class="back"><a href="/">← Voltar ao painel</a></div><div id="ui"></div>
<script src="/docs/assets/swagger-ui-bundle.js"></script><script src="/docs/assets/swagger-ui-standalone-preset.js"></script>
<script src="/w/${ws.handle}/docs/init.js${module ? `?module=${module}` : ""}"></script></body></html>`;
  });
  // Script separado: a CSP do helmet não permite script inline. Lista os módulos, então segue a mesma regra das docs.
  app.get<{ Params: { handle: string }; Querystring: { module?: string } }>("/w/:handle/docs/init.js", async (req, reply) => {
    const ws = await open(req, req.params.handle);
    const root = `/w/${ws.handle}`;
    const urls = [{ url: `${root}/openapi.json`, name: "Todos os módulos" }, ...ws.registry.enabled().map((m) => ({ url: `${root}/openapi/${m.slug}.json`, name: m.title }))];
    const q = req.query.module;
    reply.type("application/javascript; charset=utf-8").header("Cache-Control", "no-store");
    return `window.ui = SwaggerUIBundle({
  urls: ${JSON.stringify(urls)},
  "urls.primaryName": ${JSON.stringify(urls.find((u) => u.url.endsWith(`/${q}.json`))?.name ?? urls[0].name)},
  dom_id: "#ui",
  deepLinking: true,
  persistAuthorization: true,
  withCredentials: true,
  displayRequestDuration: true,
  filter: true,
  tryItOutEnabled: true,
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
  layout: "StandaloneLayout"
});`;
  });

  // Endereços antigos (sem workspace): levam ao workspace de quem chama ou, com a compatibilidade ligada, ao legado.
  const target = async (req: FastifyRequest): Promise<string> => {
    const p = await resolvePrincipal(req, ctx).catch(() => undefined);
    const own = p?.workspaceId ? ctx.workspaces.get(p.workspaceId) : undefined;
    const ws = own ?? (ctx.settings.bool("compat.legacyRoutes") ? ctx.workspaces.legacy() : undefined);
    if (!ws) throw notFound("A documentação agora é por workspace: /w/<handle>/docs.");
    return `/w/${ws.handle}`;
  };
  const query = (req: FastifyRequest) => {
    const i = req.url.indexOf("?");
    return i >= 0 ? req.url.slice(i) : "";
  };
  app.get("/openapi.json", async (req, reply) => reply.redirect(`${await target(req)}/openapi.json`));
  app.get("/openapi.yaml", async (req, reply) => reply.redirect(`${await target(req)}/openapi.yaml`));
  app.get<{ Params: { file: string } }>("/openapi/:file", async (req, reply) => {
    if (!/^[a-z0-9-]+\.(json|yaml)$/.test(req.params.file)) throw notFound();
    return reply.redirect(`${await target(req)}/openapi/${req.params.file}`);
  });
  app.get("/docs", async (req, reply) => reply.redirect(`${await target(req)}/docs${query(req)}`));
}
