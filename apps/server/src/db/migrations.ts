import type { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { suggestHandle } from "../lib/handles.ts";

/** SQL puro ou função; fkOff desliga as foreign keys durante a migração (necessário para reconstruir tabelas). */
type Migration = string | { fkOff?: boolean; up: (db: DatabaseSync) => void };

// Migrações em ordem; a versão aplicada fica em PRAGMA user_version.
const MIGRATIONS: Migration[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','editor','viewer')),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT,
    last_used_at TEXT,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE modules (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL CHECK (source IN ('builtin','ai','manual')),
    enabled INTEGER NOT NULL DEFAULT 1,
    definition TEXT,
    prompt TEXT,
    ai_meta TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    seeded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE records (
    module_slug TEXT NOT NULL,
    resource_slug TEXT NOT NULL,
    id INTEGER NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (module_slug, resource_slug, id)
  );
  CREATE TABLE plans (
    id TEXT PRIMARY KEY,
    module_slug TEXT NOT NULL,
    action TEXT NOT NULL,
    request TEXT NOT NULL,
    body TEXT NOT NULL,
    ops TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','confirmed','cancelled','expired','blocked')),
    confirm_phrase TEXT,
    created_by TEXT,
    expires_at TEXT NOT NULL,
    executed_at TEXT,
    result TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX plans_module ON plans(module_slug, created_at);
  `,
  // v2: workspaces isolados por conta, papéis admin|user, convites, settings por usuário/workspace.
  { fkOff: true, up: workspacesV2 },
];

export function migrate(db: DatabaseSync, upTo = MIGRATIONS.length): void {
  const current = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let v = current; v < Math.min(upTo, MIGRATIONS.length); v++) {
    const m = MIGRATIONS[v];
    const fkOff = typeof m !== "string" && m.fkOff;
    // PRAGMA foreign_keys não muda dentro de transação: precisa vir antes do BEGIN.
    if (fkOff) db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN");
    try {
      if (typeof m === "string") db.exec(m);
      else m.up(db);
      if (fkOff) {
        const broken = db.prepare("PRAGMA foreign_key_check").all();
        if (broken.length) throw new Error(`migração ${v + 1} deixou referências quebradas: ${JSON.stringify(broken.slice(0, 5))}`);
      }
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    } finally {
      if (fkOff) db.exec("PRAGMA foreign_keys = ON");
    }
  }
}

function workspacesV2(db: DatabaseSync): void {
  const now = new Date().toISOString();
  db.exec(`
  CREATE TABLE users_new (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','user')),
    active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    password_changed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  INSERT INTO users_new (id, name, email, password_hash, role, active, created_at, updated_at)
    SELECT id, name, email, password_hash, CASE role WHEN 'admin' THEN 'admin' ELSE 'user' END, active, created_at, updated_at FROM users;
  DROP TABLE users;
  ALTER TABLE users_new RENAME TO users;

  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
    owner_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE workspace_settings (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, key)
  );
  CREATE TABLE user_settings (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    email TEXT COLLATE NOCASE,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
    note TEXT,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE retired_handles (
    handle TEXT PRIMARY KEY COLLATE NOCASE,
    retired_at TEXT NOT NULL
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor_user_id TEXT,
    ip TEXT,
    action TEXT NOT NULL,
    target TEXT,
    meta TEXT
  );
  CREATE INDEX audit_at ON audit_log(at);

  CREATE TABLE modules_new (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL CHECK (source IN ('builtin','ai','manual')),
    enabled INTEGER NOT NULL DEFAULT 1,
    definition TEXT,
    prompt TEXT,
    ai_meta TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    seeded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, slug)
  );
  CREATE TABLE records_new (
    workspace_id TEXT NOT NULL,
    module_slug TEXT NOT NULL,
    resource_slug TEXT NOT NULL,
    id INTEGER NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, module_slug, resource_slug, id),
    FOREIGN KEY (workspace_id, module_slug) REFERENCES modules(workspace_id, slug) ON DELETE CASCADE
  );
  CREATE TABLE plans_new (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    module_slug TEXT NOT NULL,
    action TEXT NOT NULL,
    request TEXT NOT NULL,
    body TEXT NOT NULL,
    ops TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','confirmed','cancelled','expired','blocked')),
    confirm_phrase TEXT,
    created_by TEXT,
    expires_at TEXT NOT NULL,
    executed_at TEXT,
    result TEXT,
    created_at TEXT NOT NULL
  );
  ALTER TABLE api_keys ADD COLUMN workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE;
  `);

  // Um workspace por usuário; handle a partir do e-mail.
  const users = db.prepare("SELECT id, email, role, active FROM users ORDER BY created_at, rowid").all() as { id: string; email: string; role: string; active: number }[];
  const taken = new Set<string>();
  const insertWs = db.prepare("INSERT INTO workspaces (id, handle, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)");
  const wsOf = new Map<string, string>();
  for (const u of users) {
    const handle = suggestHandle(u.email.split("@")[0] ?? "", (h) => taken.has(h));
    taken.add(handle);
    const wsId = randomBytes(12).toString("base64url");
    insertWs.run(wsId, handle, u.id, now, now);
    wsOf.set(u.id, wsId);
  }
  db.exec("UPDATE api_keys SET workspace_id = (SELECT w.id FROM workspaces w WHERE w.owner_user_id = api_keys.user_id)");

  // Os dados que já existiam ficam com o admin mais antigo (ativo, se houver). Sem usuários, só havia a semente: descarta.
  const admin = users.find((u) => u.role === "admin" && u.active) ?? users.find((u) => u.role === "admin");
  const legacy = admin ? wsOf.get(admin.id) : undefined;
  if (legacy) {
    db.prepare("INSERT INTO modules_new SELECT ?, slug, title, description, source, enabled, definition, prompt, ai_meta, version, seeded_at, created_at, updated_at FROM modules").run(legacy);
    db.prepare("INSERT INTO records_new SELECT ?, r.module_slug, r.resource_slug, r.id, r.data, r.created_at, r.updated_at FROM records r WHERE EXISTS (SELECT 1 FROM modules m WHERE m.slug = r.module_slug)").run(legacy);
    db.prepare("INSERT INTO plans_new SELECT id, ?, module_slug, action, request, body, ops, status, confirm_phrase, created_by, expires_at, executed_at, result, created_at FROM plans").run(legacy);
    // auth.required=false virou acesso público por workspace; docs eram públicas por padrão.
    const required = db.prepare("SELECT value FROM settings WHERE key = 'auth.required'").get() as { value: string } | undefined;
    const setWs = db.prepare("INSERT INTO workspace_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?)");
    if (required?.value === "false") setWs.run(legacy, "workspace.publicAccess", JSON.stringify("write"), now);
    // Docs e imagens eram públicas por padrão; o workspace legado continua igual (os novos nascem privados).
    if (!db.prepare("SELECT 1 FROM settings WHERE key = 'auth.publicDocs'").get()) setWs.run(legacy, "auth.publicDocs", "true", now);
    if (!db.prepare("SELECT 1 FROM settings WHERE key = 'auth.publicImages'").get()) setWs.run(legacy, "auth.publicImages", "true", now);
  }
  db.exec(`
  DELETE FROM settings WHERE key = 'auth.required';
  DROP TABLE records;
  DROP TABLE plans;
  DROP TABLE modules;
  ALTER TABLE modules_new RENAME TO modules;
  ALTER TABLE records_new RENAME TO records;
  ALTER TABLE plans_new RENAME TO plans;
  CREATE INDEX plans_ws_module ON plans(workspace_id, module_slug, created_at);
  CREATE INDEX api_keys_ws ON api_keys(workspace_id);
  `);
}
