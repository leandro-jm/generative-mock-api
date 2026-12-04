// Migração v1 → v2: instalações antigas viram workspaces sem perder dados, sessões nem chaves.
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../src/db/migrations.ts";
import { RESERVED_HANDLES, handleProblem } from "../src/lib/handles.ts";

function v1(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db, 1);
  return db;
}

const ts = "2026-01-01T00:00:00.000Z";

describe("migração para workspaces", () => {
  it("move os dados para o admin mais antigo e preserva sessões e chaves", () => {
    const db = v1();
    const user = db.prepare("INSERT INTO users (id, name, email, password_hash, role, active, created_at, updated_at) VALUES (?, ?, ?, 'scrypt$x$y', ?, 1, ?, ?)");
    user.run("u-admin", "Admin", "admin@empresa.com", "admin", ts, ts);
    user.run("u-editor", "Editora", "admin@outra.com", "editor", "2026-01-02T00:00:00.000Z", ts);
    user.run("u-viewer", "Leitor", "leitor@empresa.com", "viewer", "2026-01-03T00:00:00.000Z", ts);
    db.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('s1', 'u-admin', '2099-01-01', ?)").run(ts);
    db.prepare("INSERT INTO api_keys (id, name, prefix, hash, scopes, user_id, created_at) VALUES ('k1', 'chave', 'mk_x', 'h1', '[\"*\"]', 'u-editor', ?)").run(ts);
    db.prepare("INSERT INTO modules (slug, title, source, enabled, definition, created_at, updated_at) VALUES ('pets', 'Pets', 'manual', 1, '{}', ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO records (module_slug, resource_slug, id, data, created_at, updated_at) VALUES ('pets', 'animais', 1, '{\"nome\":\"Rex\"}', ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO records (module_slug, resource_slug, id, data, created_at, updated_at) VALUES ('orfao', 'x', 1, '{}', ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO plans (id, module_slug, action, request, body, ops, status, expires_at, created_at) VALUES ('p1', 'pets', 'delete', '{}', '{}', '[]', 'pending', '2099-01-01', ?)").run(ts);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('auth.required', 'false', ?)").run(ts);

    migrate(db);

    expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(2);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    const roles = Object.fromEntries((db.prepare("SELECT id, role FROM users").all() as { id: string; role: string }[]).map((r) => [r.id, r.role]));
    expect(roles).toEqual({ "u-admin": "admin", "u-editor": "user", "u-viewer": "user" });
    const ws = db.prepare("SELECT w.id, w.handle, w.owner_user_id FROM workspaces w").all() as { id: string; handle: string; owner_user_id: string }[];
    expect(ws.length).toBe(3);
    const handles = Object.fromEntries(ws.map((w) => [w.owner_user_id, w.handle]));
    // "admin" é reservado; o segundo "admin" (de outro domínio) ganha sufixo diferente
    expect(new Set(Object.values(handles)).size).toBe(3);
    for (const h of Object.values(handles)) expect(handleProblem(h), h).toBeNull();
    expect(RESERVED_HANDLES.has(handles["u-admin"])).toBe(false);
    expect(handles["u-viewer"]).toBe("leitor");
    const adminWs = ws.find((w) => w.owner_user_id === "u-admin")!.id;
    expect(db.prepare("SELECT workspace_id FROM modules").all()).toEqual([{ workspace_id: adminWs }]);
    expect(db.prepare("SELECT workspace_id, module_slug FROM records").all()).toEqual([{ workspace_id: adminWs, module_slug: "pets" }]);
    expect(db.prepare("SELECT workspace_id FROM plans").all()).toEqual([{ workspace_id: adminWs }]);
    // nada some em cascata ao reconstruir users
    expect(db.prepare("SELECT id FROM sessions").all()).toEqual([{ id: "s1" }]);
    const editorWs = ws.find((w) => w.owner_user_id === "u-editor")!.id;
    expect(db.prepare("SELECT id, workspace_id FROM api_keys").all()).toEqual([{ id: "k1", workspace_id: editorWs }]);
    // auth.required=false vira acesso público no workspace legado; docs continuam públicas lá
    expect(db.prepare("SELECT key FROM settings WHERE key = 'auth.required'").get()).toBeUndefined();
    const wsSettings = Object.fromEntries((db.prepare("SELECT key, value FROM workspace_settings WHERE workspace_id = ?").all(adminWs) as { key: string; value: string }[]).map((r) => [r.key, JSON.parse(r.value)]));
    expect(wsSettings).toEqual({ "workspace.publicAccess": "write", "auth.publicDocs": true, "auth.publicImages": true });
    // FKs novas funcionam: apagar o usuário leva o workspace e os dados
    db.prepare("DELETE FROM users WHERE id = 'u-admin'").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM records").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM plans").get()).toEqual({ n: 0 });
  });

  it("sem usuários, descarta a semente antiga", () => {
    const db = v1();
    db.prepare("INSERT INTO modules (slug, title, source, enabled, created_at, updated_at) VALUES ('rh', 'RH', 'builtin', 1, ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO records (module_slug, resource_slug, id, data, created_at, updated_at) VALUES ('rh', 'cargos', 1, '{}', ?, ?)").run(ts, ts);
    migrate(db);
    expect(db.prepare("SELECT COUNT(*) AS n FROM modules").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM records").get()).toEqual({ n: 0 });
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });
});
