// CSRF, CORS, força bruta, sessões, cotas, tokens revogados e chaves de IA por usuário.
import { beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../src/context.ts";
import { ADMIN, cookieOf, createKey, installDemos, login, makeApp, setupAdmin, signup } from "./helpers.ts";

let app: FastifyInstance;
let ctx: AppContext;
let admin: string;
let user: { cookie: string; handle: string; userId: string };

beforeAll(async () => {
  ({ app, ctx } = await makeApp());
  admin = await setupAdmin(app);
  user = await signup(app, ctx, { handle: "usuaria", email: "usuaria@exemplo.com" });
});

describe("CSRF", () => {
  const evil = "https://evil.example";
  it("bloqueia mudança com cookie vinda de outro site", async () => {
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, origin: evil }, payload: { name: "x", scopes: ["*"] } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, "sec-fetch-site": "cross-site" }, payload: { name: "x", scopes: ["*"] } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, origin: "null" }, payload: { name: "x", scopes: ["*"] } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, referer: `${evil}/pagina` }, payload: { name: "x", scopes: ["*"] } })).statusCode).toBe(403);
  });
  it("login e cadastro também (login CSRF)", async () => {
    expect((await app.inject({ method: "POST", url: "/admin-api/login", headers: { origin: evil }, payload: { email: ADMIN.email, password: ADMIN.password } })).statusCode).toBe(403);
  });
  it("aceita o próprio painel e clientes que não são navegador", async () => {
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, "sec-fetch-site": "same-origin" }, payload: { name: "ok1", scopes: ["*"] } })).statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, origin: "http://localhost:80" }, payload: { name: "ok2", scopes: ["*"] } })).statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie }, payload: { name: "ok3", scopes: ["*"] } })).statusCode).toBe(201);
  });
  it("origens extras do painel (ex.: Vite em dev)", async () => {
    ctx.settings.set("general.panelOrigins", "http://localhost:5173");
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, origin: "http://localhost:5173", "sec-fetch-site": "same-site" }, payload: { name: "vite", scopes: ["*"] } })).statusCode).toBe(201);
    ctx.settings.reset("general.panelOrigins");
  });
  it("Authorization que não autentica não pula o CSRF; URL codificada também não", async () => {
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, origin: "https://evil.example", authorization: "Basic eA==" }, payload: { name: "x", scopes: ["*"] } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie, origin: "https://evil.example", authorization: "Bearer " }, payload: { name: "x", scopes: ["*"] } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/%61dmin-api/login", headers: { origin: "https://evil.example" }, payload: { email: ADMIN.email, password: ADMIN.password } })).statusCode).toBe(403);
  });
  it("API key de outra origem passa (não depende de cookie)", async () => {
    await installDemos(app, user.cookie, ["livros"]);
    const key = await createKey(app, user.cookie);
    const res = await app.inject({ method: "POST", url: "/api/v1/w/usuaria/livros/autores", headers: { "x-api-key": key, origin: evil }, payload: { nome: "Autora" } });
    expect(res.statusCode, res.body).toBe(201);
  });
});

describe("CORS", () => {
  it("origem externa com * recebe CORS sem credenciais", async () => {
    const res = await app.inject({ method: "OPTIONS", url: "/api/v1/w/usuaria/livros/livros", headers: { origin: "https://app.exemplo.com", "access-control-request-method": "GET", "access-control-request-headers": "x-api-key" } });
    expect(res.headers["access-control-allow-origin"]).toBe("*");
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });
  it("painel recebe credenciais; /admin-api fechado para fora", async () => {
    ctx.settings.set("general.panelOrigins", "http://localhost:5173");
    const panel = await app.inject({ url: "/admin-api/me", headers: { origin: "http://localhost:5173", cookie: user.cookie } });
    expect(panel.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(panel.headers["access-control-allow-credentials"]).toBe("true");
    const outside = await app.inject({ url: "/admin-api/me", headers: { origin: "https://evil.example", cookie: user.cookie } });
    expect(outside.headers["access-control-allow-origin"]).toBeUndefined();
    ctx.settings.reset("general.panelOrigins");
  });
  it("lista fechada de origens", async () => {
    ctx.settings.set("general.corsOrigins", "https://app.exemplo.com");
    expect((await app.inject({ url: "/api/v1", headers: { origin: "https://app.exemplo.com" } })).headers["access-control-allow-origin"]).toBe("https://app.exemplo.com");
    expect((await app.inject({ url: "/api/v1", headers: { origin: "https://outra.exemplo.com" } })).headers["access-control-allow-origin"]).toBeUndefined();
    ctx.settings.reset("general.corsOrigins");
  });
});

describe("força bruta", () => {
  it("/auth/token tem limite por IP mesmo inventando X-API-Key a cada tentativa", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await app.inject({ method: "POST", url: "/api/v1/auth/token", remoteAddress: "198.51.100.7", headers: { "x-api-key": `mk_inventada_${i}` }, payload: { email: `alvo${i}@exemplo.com`, password: "chute" } });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });
  it("bloqueia e-mail+IP depois de falhas, sem trancar o dono que entra de outro IP; a resposta não muda", async () => {
    const attacker = "192.0.2.66";
    const tries = [];
    for (let i = 0; i < 5; i++) tries.push(await login(app, "usuaria@exemplo.com", `errada-${i}`, attacker));
    expect(tries.every((r) => r.statusCode === 401)).toBe(true);
    // senha certa, mas do IP bloqueado: mesma resposta de senha errada
    const locked = await login(app, "usuaria@exemplo.com", "uma-senha-boa-42", attacker);
    expect(locked.statusCode).toBe(401);
    expect(locked.json().detail).toBe(tries[0].json().detail);
    const token = await app.inject({ method: "POST", url: "/api/v1/auth/token", remoteAddress: attacker, payload: { email: "usuaria@exemplo.com", password: "uma-senha-boa-42" } });
    expect(token.statusCode).toBe(401);
    // a dona, de outro IP, entra
    expect((await login(app, "usuaria@exemplo.com", "uma-senha-boa-42", "192.0.2.10")).statusCode).toBe(200);
    // e-mail sem conta responde igual
    const ghost = await login(app, "ninguem@exemplo.com", "qualquer-coisa", "192.0.2.97");
    expect(ghost.json()).toEqual({ ...locked.json(), instance: ghost.json().instance });
  });
  it("força bruta distribuída (muitos IPs) bloqueia o e-mail inteiro; reset pelo admin libera", async () => {
    const victim = await signup(app, ctx, { handle: "alvo-distribuido", email: "alvo@exemplo.com" });
    expect(victim.cookie).toBeTruthy();
    for (let i = 0; i < 50; i++) await login(app, "alvo@exemplo.com", `chute-${i}`, `198.18.${Math.floor(i / 200)}.${(i % 200) + 1}`);
    expect((await login(app, "alvo@exemplo.com", "uma-senha-boa-42", "198.18.9.9")).statusCode).toBe(401);
    await app.inject({ method: "PATCH", url: `/admin-api/users/${victim.userId}`, headers: { cookie: admin }, payload: { password: "senha-nova-do-admin-1" } });
    expect((await login(app, "alvo@exemplo.com", "senha-nova-do-admin-1", "198.18.9.9")).statusCode).toBe(200);
  });
});

describe("sessões", () => {
  it("cada login gera um token novo e o antigo morre", async () => {
    const first = cookieOf(await login(app, ADMIN.email, ADMIN.password));
    const second = await app.inject({ method: "POST", url: "/admin-api/login", headers: { cookie: first }, payload: { email: ADMIN.email, password: ADMIN.password } });
    expect(cookieOf(second)).not.toBe(first);
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: first } })).statusCode).toBe(401);
  });
  it("em HTTPS usa cookie __Host- com Secure", async () => {
    const res = await app.inject({ method: "POST", url: "/admin-api/login", headers: { "x-forwarded-proto": "https" }, payload: { email: ADMIN.email, password: ADMIN.password } });
    expect(res.statusCode, res.body).toBe(200);
    const c = res.cookies.find((x) => x.name === "__Host-mock_session")!;
    expect(c).toBeTruthy();
    expect(c.secure).toBe(true);
    expect(c.httpOnly).toBe(true);
    expect(c.path).toBe("/");
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: `__Host-mock_session=${c.value}`, "x-forwarded-proto": "https" } })).statusCode).toBe(200);
    // em HTTPS o cookie sem prefixo (que um subdomínio poderia plantar) é ignorado
    expect((await app.inject({ url: "/admin-api/me", headers: { cookie: `mock_session=${c.value}`, "x-forwarded-proto": "https" } })).statusCode).toBe(401);
  });
  it("JWT de login morre quando a senha muda", async () => {
    const s = await signup(app, ctx, { handle: "troca-senha", email: "troca@exemplo.com" });
    const jwt = (await app.inject({ method: "POST", url: "/api/v1/auth/token", remoteAddress: "192.0.2.50", payload: { email: "troca@exemplo.com", password: "uma-senha-boa-42" } })).json().access_token;
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 1100)); // iat tem resolução de segundos
    await app.inject({ method: "PATCH", url: "/admin-api/me", headers: { cookie: s.cookie }, payload: { currentPassword: "uma-senha-boa-42", password: "outra-senha-boa-43" } });
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(401);
  });
});

describe("tokens e chaves", () => {
  it("JWT emitido por uma API key morre quando a chave é revogada", async () => {
    const created = (await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: user.cookie }, payload: { name: "temp", scopes: ["*"] } })).json();
    const jwt = (await app.inject({ method: "POST", url: "/api/v1/auth/token", payload: { apiKey: created.secret } })).json().access_token;
    const bearer = { authorization: `Bearer ${jwt}` };
    expect((await app.inject({ url: "/api/v1/w/usuaria/livros/livros", headers: bearer })).statusCode).toBe(200);
    await app.inject({ method: "POST", url: `/admin-api/api-keys/${created.key.id}/revoke`, headers: { cookie: user.cookie } });
    expect((await app.inject({ url: "/api/v1/w/usuaria/livros/livros", headers: bearer })).statusCode).toBe(401);
  });
});

describe("cotas", () => {
  it("módulos, registros e API keys por conta; admin isento", async () => {
    ctx.settings.set("limits.maxModules", 1);
    ctx.settings.set("limits.maxApiKeys", 1);
    const q = await signup(app, ctx, { handle: "cotas" });
    await installDemos(app, q.cookie, ["filmes"]);
    const second = await app.inject({ method: "POST", url: "/admin-api/modules/install", headers: { cookie: q.cookie }, payload: { slug: "livros" } });
    expect(second.statusCode).toBe(403);
    expect(second.json().quota).toBe("modules");
    await createKey(app, q.cookie);
    expect((await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: q.cookie }, payload: { name: "2", scopes: ["*"] } })).statusCode).toBe(403);
    // admin isento
    await installDemos(app, admin, ["filmes", "livros"]);

    const total = ctx.workspaces.scope(ctx.workspaces.byHandle("cotas")!).store.total();
    ctx.settings.set("limits.maxRecordsPerWorkspace", total);
    const key = (await app.inject({ method: "POST", url: "/admin-api/api-keys", headers: { cookie: q.cookie }, payload: { name: "x", scopes: ["*"] } }));
    expect(key.statusCode).toBe(403);
    const keys = (await app.inject({ url: "/admin-api/api-keys", headers: { cookie: q.cookie } })).json().data;
    await app.inject({ method: "POST", url: `/admin-api/api-keys/${keys[0].id}/revoke`, headers: { cookie: q.cookie } });
    const k2 = await createKey(app, q.cookie);
    const post = await app.inject({ method: "POST", url: "/api/v1/w/cotas/filmes/generos", headers: { "x-api-key": k2 }, payload: { nome: "Excedente" } });
    expect(post.statusCode).toBe(403);
    expect(post.json().quota).toBe("records");
    // falha no meio de um reset não deixa o módulo pela metade
    ctx.settings.set("limits.maxRecordsPerWorkspace", 10);
    expect((await app.inject({ method: "POST", url: "/admin-api/modules/filmes/reset", headers: { cookie: q.cookie } })).statusCode).toBe(403);
    expect(ctx.workspaces.scope(ctx.workspaces.byHandle("cotas")!).store.total()).toBe(total);
    for (const k of ["limits.maxModules", "limits.maxApiKeys", "limits.maxRecordsPerWorkspace"]) ctx.settings.reset(k);
  });
  it("registro grande demais e workspace cheio (bytes)", async () => {
    const key = await createKey(app, user.cookie);
    const big = await app.inject({ method: "POST", url: "/api/v1/w/usuaria/livros/autores", headers: { "x-api-key": key }, payload: { nome: "x".repeat(40 * 1024) } });
    expect(big.statusCode).toBe(413);
    expect(big.json().quota).toBe("recordKb");
    ctx.settings.set("limits.maxWorkspaceMb", 1);
    const bulk = [];
    for (let i = 0; i < 40; i++) bulk.push(await app.inject({ method: "POST", url: "/api/v1/w/usuaria/livros/autores", headers: { "x-api-key": key }, payload: { nome: "y".repeat(30 * 1024) } }));
    expect(bulk.at(-1)!.statusCode).toBe(403);
    expect(bulk.at(-1)!.json().quota).toBe("workspaceMb");
    ctx.settings.reset("limits.maxWorkspaceMb");
  });
  it("corpo grande demais nas APIs mockadas dá 413", async () => {
    const key = await createKey(app, user.cookie);
    const res = await app.inject({ method: "POST", url: "/api/v1/w/usuaria/livros/autores", headers: { "x-api-key": key, "content-type": "application/json" }, payload: JSON.stringify({ nome: "x".repeat(600 * 1024) }) });
    expect(res.statusCode).toBe(413);
  });
  it("escala de volume do workspace respeita o teto da instância", async () => {
    const ws = ctx.workspaces.byHandle("usuaria")!;
    ctx.settings.setWorkspace(ws.id, "data.scale", 10);
    expect(ctx.settings.forWorkspace(ws.id).num("data.scale")).toBe(2);
    ctx.settings.resetWorkspace(ws.id, "data.scale");
  });
});

describe("IA com a chave de cada um (BYOK)", () => {
  it("usuário não herda a chave da instância; admin herda", async () => {
    ctx.settings.set("ai.anthropicApiKey", "sk-da-instancia");
    expect((await app.inject({ url: "/admin-api/ai/status", headers: { cookie: user.cookie } })).json().configured).toBe(false);
    expect((await app.inject({ url: "/admin-api/ai/status", headers: { cookie: admin } })).json().configured).toBe(true);
    ctx.settings.set("ai.shareInstanceKey", true);
    expect((await app.inject({ url: "/admin-api/ai/status", headers: { cookie: user.cookie } })).json().configured).toBe(true);
    ctx.settings.reset("ai.shareInstanceKey");
  });
  it("a chave do usuário fica cifrada, presa a ele, e nunca volta na resposta", async () => {
    const res = await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: user.cookie }, payload: { values: { "ai.anthropicApiKey": "sk-da-usuaria" } } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain("sk-da-usuaria");
    expect(res.json().settings.find((s: { key: string }) => s.key === "ai.anthropicApiKey").isSet).toBe(true);
    const row = ctx.db.prepare("SELECT value, encrypted FROM user_settings WHERE user_id = ? AND key = 'ai.anthropicApiKey'").get(user.userId) as { value: string; encrypted: number };
    expect(row.encrypted).toBe(1);
    expect(row.value.startsWith("v1.")).toBe(true);
    expect(row.value).not.toContain("sk-da-usuaria");
    expect(ctx.settings.forUser(user.userId, false).str("ai.anthropicApiKey")).toBe("sk-da-usuaria");
    expect((await app.inject({ url: "/admin-api/ai/status", headers: { cookie: user.cookie } })).json().configured).toBe(true);
    // copiar o texto cifrado para outra conta não decifra
    const adminId = ctx.users.list().find((u) => u.email === ADMIN.email)!.id;
    ctx.db.prepare("INSERT INTO user_settings (user_id, key, value, encrypted, updated_at) VALUES (?, 'ai.anthropicApiKey', ?, 1, ?)").run(adminId, row.value, new Date().toISOString());
    ctx.settings.forget({ userId: adminId });
    expect(ctx.settings.forUser(adminId, false).str("ai.anthropicApiKey")).toBe("");
  });
  it("base URL fora da lista é recusada para usuário comum (SSRF)", async () => {
    const bad = await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: user.cookie }, payload: { values: { "ai.openaiBaseUrl": "http://169.254.169.254/latest" } } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: user.cookie }, payload: { values: { "ai.openaiBaseUrl": "https://openrouter.ai/api/v1/" } } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await app.inject({ method: "PUT", url: "/admin-api/account/settings", headers: { cookie: admin }, payload: { values: { "ai.openaiBaseUrl": "http://ollama:11434/v1" } } })).statusCode).toBe(200);
  });
  it("com a chave compartilhada, a OpenAI da instância não vai para a base URL do usuário", async () => {
    ctx.settings.set("ai.openaiApiKey", "sk-openai-instancia");
    ctx.settings.set("ai.shareInstanceKey", true);
    expect(ctx.settings.forUser(user.userId, true).str("ai.openaiApiKey")).toBe("");
    ctx.settings.reset("ai.shareInstanceKey");
  });
  it("limite de gerações por hora", async () => {
    ctx.settings.set("limits.aiGenerationsPerHour", 1);
    ctx.ai.override = { name: "fake", model: "f", generate: async () => { throw new Error("não deveria chamar duas vezes"); }, test: async () => "ok" };
    const first = await app.inject({ method: "POST", url: "/admin-api/ai/generate", headers: { cookie: user.cookie }, payload: { prompt: "qualquer" } });
    expect(first.statusCode).toBe(500);
    const second = await app.inject({ method: "POST", url: "/admin-api/ai/generate", headers: { cookie: user.cookie }, payload: { prompt: "qualquer" } });
    expect(second.statusCode).toBe(429);
    ctx.ai.override = undefined;
    ctx.settings.reset("limits.aiGenerationsPerHour");
  });
});
