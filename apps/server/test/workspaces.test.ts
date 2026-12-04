// Isolamento entre workspaces: nada de um aparece, muda ou é aceito no outro.
import { beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../src/context.ts";
import { createKey, installDemos, makeApp, setupAdmin, signup } from "./helpers.ts";

let app: FastifyInstance;
let ctx: AppContext;
let admin: string;
let a: { cookie: string; handle: string; userId: string; key: string };
let b: { cookie: string; handle: string; userId: string; key: string };

const PETS = {
  definition: {
    slug: "pets",
    title: "Pets",
    description: "Animais",
    resources: [{ slug: "animais", label: "Animal", labelPlural: "Animais", titleField: "nome", fields: [{ name: "nome", label: "Nome", type: "string", required: true }] }],
  },
  counts: 5,
};

beforeAll(async () => {
  ({ app, ctx } = await makeApp());
  admin = await setupAdmin(app);
  const sa = await signup(app, ctx, { handle: "ana" });
  const sb = await signup(app, ctx, { handle: "bruno" });
  await installDemos(app, sa.cookie, ["filmes"]);
  await installDemos(app, sb.cookie, ["filmes"]);
  a = { ...sa, key: await createKey(app, sa.cookie) };
  b = { ...sb, key: await createKey(app, sb.cookie) };
});

const get = (url: string, headers: Record<string, string>) => app.inject({ url, headers });

describe("dados isolados", () => {
  it("mesmo demo nos dois workspaces, dados independentes", async () => {
    const before = (await get("/api/v1/w/bruno/filmes/filmes/1", { "x-api-key": b.key })).json();
    const patched = await app.inject({ method: "PATCH", url: "/api/v1/w/ana/filmes/filmes/1", headers: { "x-api-key": a.key }, payload: { titulo: "Só da Ana" } });
    expect(patched.statusCode, patched.body).toBe(200);
    expect((await get("/api/v1/w/ana/filmes/filmes/1", { "x-api-key": a.key })).json().titulo).toBe("Só da Ana");
    expect((await get("/api/v1/w/bruno/filmes/filmes/1", { "x-api-key": b.key })).json().titulo).toBe(before.titulo);
  });
  it("o mesmo slug pode existir em workspaces diferentes", async () => {
    expect((await app.inject({ method: "POST", url: "/admin-api/modules", headers: { cookie: b.cookie }, payload: PETS })).statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: "/admin-api/modules", headers: { cookie: a.cookie }, payload: { ...PETS, counts: 2 } })).statusCode).toBe(201);
    expect((await get("/api/v1/w/ana/pets/animais", { "x-api-key": a.key })).json().meta.total).toBe(2);
    expect((await get("/api/v1/w/bruno/pets/animais", { "x-api-key": b.key })).json().meta.total).toBe(5);
  });
  it("o admin não enxerga os módulos dos usuários", async () => {
    expect((await app.inject({ url: "/admin-api/modules", headers: { cookie: admin } })).json().data).toEqual([]);
    expect((await app.inject({ url: "/admin-api/modules/pets", headers: { cookie: admin } })).statusCode).toBe(404);
  });
});

describe("credenciais presas ao workspace do dono", () => {
  it("API key, JWT e sessão de outro workspace dão 403", async () => {
    expect((await get("/api/v1/w/ana/filmes/filmes", { "x-api-key": b.key })).statusCode).toBe(403);
    expect((await get("/api/v1/w/bruno/filmes/filmes", { "x-api-key": a.key })).statusCode).toBe(403);
    const token = (await app.inject({ method: "POST", url: "/api/v1/auth/token", payload: { apiKey: b.key } })).json().access_token;
    expect((await get("/api/v1/w/ana/filmes/filmes", { authorization: `Bearer ${token}` })).statusCode).toBe(403);
    expect((await get("/api/v1/w/bruno/filmes/filmes", { authorization: `Bearer ${token}` })).statusCode).toBe(200);
    expect((await get("/api/v1/w/ana/filmes/filmes", { cookie: b.cookie })).statusCode).toBe(403);
    // nem o admin entra no workspace de um usuário
    expect((await get("/api/v1/w/ana/filmes/filmes", { cookie: admin })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/v1/w/ana/filmes/_reset", headers: { "x-api-key": b.key } })).statusCode).toBe(403);
  });
  it("workspace inexistente dá 404", async () => {
    expect((await get("/api/v1/w/ninguem/filmes/filmes", { "x-api-key": a.key })).statusCode).toBe(404);
  });
  it("catálogo do workspace só para o dono", async () => {
    const own = await get("/api/v1/w/ana", { "x-api-key": a.key });
    expect(own.statusCode).toBe(200);
    expect(own.json().modules.map((m: { slug: string }) => m.slug).sort()).toEqual(["filmes", "pets"]);
    expect((await get("/api/v1/w/ana", { "x-api-key": b.key })).statusCode).toBe(403);
    expect((await get("/api/v1/w/ana", {})).statusCode).toBe(401);
    // o catálogo da instância não lista módulos de ninguém
    const inst = (await get("/api/v1", {})).json();
    expect(inst.modules).toBeUndefined();
    expect((await get("/api/v1", { "x-api-key": a.key })).json().workspace.handle).toBe("ana");
  });
});

describe("painel sem IDOR", () => {
  it("módulo de B não existe para A em nenhuma rota", async () => {
    // remove o pets de A para testar só o de B
    await app.inject({ method: "DELETE", url: "/admin-api/modules/pets", headers: { cookie: a.cookie } });
    for (const [method, url, payload] of [
      ["GET", "/admin-api/modules/pets", undefined],
      ["PATCH", "/admin-api/modules/pets", { enabled: false }],
      ["POST", "/admin-api/modules/pets/reset", undefined],
      ["POST", "/admin-api/modules/pets/generate", { resource: "animais", count: 1 }],
      ["PUT", "/admin-api/modules/pets/definition", PETS],
      ["DELETE", "/admin-api/modules/pets", undefined],
    ] as const) {
      const res = await app.inject({ method, url, headers: { cookie: a.cookie }, payload: payload as object | undefined });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    expect((await get("/api/v1/w/bruno/pets/animais", { "x-api-key": b.key })).json().meta.total).toBe(5);
  });
  it("planos de B não abrem nem confirmam por A", async () => {
    const plan = (await app.inject({ method: "POST", url: "/api/v1/w/bruno/filmes/plans", headers: { "x-api-key": b.key }, payload: { action: "delete", resource: "avaliacoes", ids: [1] } })).json();
    expect(plan.confirmation.confirmUrl).toBe(`/api/v1/w/bruno/filmes/plans/${plan.id}/confirm`);
    expect((await get(`/api/v1/w/ana/filmes/plans/${plan.id}`, { "x-api-key": a.key })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/v1/w/ana/filmes/plans/${plan.id}/confirm`, headers: { "x-api-key": a.key }, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/v1/w/bruno/filmes/plans/${plan.id}/confirm`, headers: { "x-api-key": a.key }, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url: "/api/v1/w/ana/filmes/avaliacoes/1", headers: { "x-api-key": a.key, "x-confirm-plan": plan.id } })).statusCode).toBe(404);
    expect((await get(`/api/v1/w/bruno/filmes/plans/${plan.id}`, { "x-api-key": b.key })).json().status).toBe("pending");
  });
  it("chaves de B não aparecem, não revogam e não excluem por A", async () => {
    const keysB = (await app.inject({ url: "/admin-api/api-keys", headers: { cookie: b.cookie } })).json().data;
    const id = keysB[0].id;
    expect((await app.inject({ url: "/admin-api/api-keys?all=1", headers: { cookie: a.cookie } })).json().data.every((k: { user_id: string }) => k.user_id === a.userId)).toBe(true);
    expect((await app.inject({ method: "POST", url: `/admin-api/api-keys/${id}/revoke`, headers: { cookie: a.cookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/admin-api/api-keys/${id}`, headers: { cookie: a.cookie } })).statusCode).toBe(404);
    expect((await get("/api/v1/w/bruno/filmes/generos", { "x-api-key": b.key })).statusCode).toBe(200);
  });
  it("IA não usa módulo de outro workspace como ponto de partida", async () => {
    const res = await app.inject({ method: "POST", url: "/admin-api/ai/generate", headers: { cookie: a.cookie }, payload: { prompt: "mais pets", previousSlug: "pets" } });
    expect(res.statusCode).toBe(404);
  });
});

describe("documentação por workspace", () => {
  it("privada: dono vê, outros não; paths com o prefixo do workspace", async () => {
    expect((await get("/w/ana/openapi.json", {})).statusCode).toBe(401);
    expect((await get("/w/ana/openapi.json", { "x-api-key": b.key })).statusCode).toBe(403);
    expect((await get("/w/ana/docs/init.js", { cookie: b.cookie })).statusCode).toBe(403);
    const spec = (await get("/w/ana/openapi.json", { cookie: a.cookie })).json();
    expect(Object.keys(spec.paths).some((p) => p.startsWith("/api/v1/w/ana/filmes/"))).toBe(true);
    expect(Object.keys(spec.paths).some((p) => p.includes("/pets/"))).toBe(false);
  });
  it("pública quando o dono libera", async () => {
    const res = await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: b.cookie }, payload: { values: { "auth.publicDocs": true } } });
    expect(res.statusCode, res.body).toBe(200);
    expect((await get("/w/bruno/openapi.json", {})).statusCode).toBe(200);
    expect((await get("/w/ana/openapi.json", {})).statusCode).toBe(401);
  });
});

describe("acesso público e imagens por workspace", () => {
  it("publicAccess de um workspace não afeta o outro", async () => {
    await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: a.cookie }, payload: { values: { "workspace.publicAccess": "read" } } });
    expect((await get("/api/v1/w/ana/filmes/generos", {})).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/v1/w/ana/filmes/generos", payload: { nome: "X" } })).statusCode).toBe(401);
    expect((await get("/api/v1/w/bruno/filmes/generos", {})).statusCode).toBe(401);
    // credencial de outro workspace num workspace público: entra como anônimo (só o que é público)
    expect((await get("/api/v1/w/ana/filmes/generos", { "x-api-key": b.key })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/v1/w/ana/filmes/generos", headers: { "x-api-key": b.key }, payload: { nome: "X" } })).statusCode).toBe(403);
    await app.inject({ method: "DELETE", url: "/admin-api/account/settings/workspace.publicAccess", headers: { cookie: a.cookie } });
    expect((await get("/api/v1/w/ana/filmes/generos", {})).statusCode).toBe(401);
  });
  it("imagens seguem o publicImages do workspace (privadas por padrão: mostram o título)", async () => {
    expect((await get("/api/v1/w/ana/filmes/filmes/1/poster.svg", {})).statusCode).toBe(401);
    expect((await get("/api/v1/w/ana/filmes/filmes/1/poster.svg", { "x-api-key": a.key })).statusCode).toBe(200);
    await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: b.cookie }, payload: { values: { "auth.publicImages": true } } });
    expect((await get("/api/v1/w/bruno/filmes/filmes/1/poster.svg", {})).statusCode).toBe(200);
    expect((await get("/api/v1/w/ana/filmes/filmes/1/poster.svg", {})).statusCode).toBe(401);
  });
  it("_reset num workspace público-escrita: só o dono", async () => {
    await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: b.cookie }, payload: { values: { "workspace.publicAccess": "write" } } });
    expect((await app.inject({ method: "POST", url: "/api/v1/w/bruno/filmes/_reset", headers: { "x-api-key": a.key } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/v1/w/bruno/filmes/_reset", headers: { cookie: a.cookie, "sec-fetch-site": "same-origin" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/v1/w/bruno/filmes/_reset" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/w/bruno/filmes/_reset", headers: { "x-api-key": b.key } })).statusCode).toBe(200);
    await app.inject({ method: "DELETE", url: "/admin-api/account/settings/workspace.publicAccess", headers: { cookie: b.cookie } });
  });
  it("a API pública do módulo não expõe o prompt de IA", async () => {
    const m = (await get("/api/v1/w/bruno/pets", { "x-api-key": b.key })).json();
    expect(m.slug).toBe("pets");
    expect("prompt" in m || "aiMeta" in m).toBe(false);
  });
  it("configurações de comportamento valem só no workspace", async () => {
    await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: a.cookie }, payload: { values: { "mock.defaultPageSize": 3 } } });
    expect((await get("/api/v1/w/ana/filmes/filmes", { "x-api-key": a.key })).json().data.length).toBe(3);
    expect((await get("/api/v1/w/bruno/filmes/filmes", { "x-api-key": b.key })).json().data.length).toBe(20);
  });
  it("Minha conta não muda configuração da instância", async () => {
    const res = await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: a.cookie }, payload: { values: { "auth.signup": "open", "limits.maxModules": 0 } } });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.length).toBe(2);
  });
});

describe("exclusão de conta", () => {
  it("apaga workspace, módulos, registros, planos e chaves em cascata", async () => {
    const c = await signup(app, ctx, { handle: "carla" });
    await installDemos(app, c.cookie, ["livros"]);
    const key = await createKey(app, c.cookie);
    await app.inject({ method: "POST", url: "/api/v1/w/carla/livros/plans", headers: { "x-api-key": key }, payload: { action: "delete", resource: "autores", ids: [1] } });
    const wsId = ctx.workspaces.byHandle("carla")!.id;
    const count = (sql: string) => (ctx.db.prepare(sql).get(wsId) as { n: number }).n;
    expect(count("SELECT COUNT(*) AS n FROM records WHERE workspace_id = ?")).toBeGreaterThan(0);
    expect((await app.inject({ method: "DELETE", url: `/admin-api/users/${c.userId}`, headers: { cookie: admin } })).statusCode).toBe(204);
    for (const t of ["records", "modules", "plans", "api_keys", "workspace_settings"]) expect(count(`SELECT COUNT(*) AS n FROM ${t} WHERE workspace_id = ?`), t).toBe(0);
    expect(ctx.workspaces.byHandle("carla")).toBeUndefined();
    expect((await get("/api/v1/w/carla/livros/livros", { "x-api-key": key })).statusCode).toBe(404);
    expect((await get("/api/v1/auth/me", { "x-api-key": key })).statusCode).toBe(401);
    // o handle fica em quarentena: ninguém herda as URLs (e os clientes) de quem saiu
    await expect(signup(app, ctx, { handle: "carla", email: "carla2@exemplo.com" })).rejects.toThrow(/já está em uso/);
  });
});
