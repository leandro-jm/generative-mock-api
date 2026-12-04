import type { Db } from "../db/index.ts";
import { now } from "../db/index.ts";
import { badRequest } from "../lib/errors.ts";
import { decrypt, encrypt } from "./crypto.ts";
import { GROUPS, SETTINGS, SETTINGS_BY_KEY, parseEnvValue, type SettingDef, type SettingScope } from "./registry.ts";

/** instance: herdado do valor da instância (em Minha conta). */
export type SettingSource = "ui" | "env" | "default" | "instance";

export interface SettingView {
  key: string;
  group: string;
  label: string;
  description: string;
  type: SettingDef["type"];
  scope: SettingScope;
  options?: SettingDef["options"];
  placeholder?: string;
  restart: boolean;
  env?: string;
  source: SettingSource;
  value: unknown;
  default: unknown;
  /** Para segredos: se há valor (o valor em si nunca sai do servidor). */
  isSet?: boolean;
}

/** Leitura de configurações: a da instância ou a de um workspace/usuário (com sobrescritas). */
export interface SettingsReader {
  get<T = unknown>(key: string): T;
  num(key: string): number;
  bool(key: string): boolean;
  str(key: string): string;
}

type Listener = (key: string) => void;
type Overrides = Map<string, unknown>;

const scopeOf = (def: SettingDef): SettingScope => def.scope ?? "instance";
const MAX_CACHED = 2000;

function reader(get: (key: string) => unknown): SettingsReader {
  return {
    get: <T>(key: string) => get(key) as T,
    num: (key) => get(key) as number,
    bool: (key) => get(key) as boolean,
    str: (key) => get(key) as string,
  };
}

export class SettingsService implements SettingsReader {
  private cache = new Map<string, { value: unknown; source: SettingSource }>();
  private wsCache = new Map<string, Overrides>();
  private userCache = new Map<string, Overrides>();
  private listeners: Listener[] = [];
  private db: Db;
  private secret: string;
  private envSource: NodeJS.ProcessEnv;

  constructor(db: Db, secret: string, envSource: NodeJS.ProcessEnv = process.env) {
    this.db = db;
    this.secret = secret;
    this.envSource = envSource;
    this.reload();
  }

  reload(): void {
    this.cache.clear();
    const rows = this.db.prepare("SELECT key, value, encrypted FROM settings").all() as { key: string; value: string; encrypted: number }[];
    const stored = new Map(rows.map((r) => [r.key, r]));
    for (const def of SETTINGS) {
      const row = stored.get(def.key);
      if (row) {
        const raw = row.encrypted ? decrypt(row.value, this.secret) : row.value;
        this.cache.set(def.key, { value: JSON.parse(raw), source: "ui" });
        continue;
      }
      const envRaw = def.env ? this.envSource[def.env] : undefined;
      if (envRaw !== undefined && envRaw !== "") {
        try {
          const parsed = def.schema.parse(parseEnvValue(def, envRaw));
          this.cache.set(def.key, { value: parsed, source: "env" });
          continue;
        } catch {
          // env inválida: cai no padrão (a tela mostra a origem).
        }
      }
      this.cache.set(def.key, { value: def.default, source: "default" });
    }
  }

  get<T = unknown>(key: string): T {
    const hit = this.cache.get(key);
    if (!hit) throw new Error(`setting desconhecida: ${key}`);
    return hit.value as T;
  }

  num(key: string): number {
    return this.get<number>(key);
  }
  bool(key: string): boolean {
    return this.get<boolean>(key);
  }
  str(key: string): string {
    return this.get<string>(key);
  }

  onChange(fn: Listener): void {
    this.listeners.push(fn);
  }

  // ---------- Sobrescritas por workspace e por usuário ----------

  private wsOverrides(wsId: string): Overrides {
    let o = this.wsCache.get(wsId);
    if (!o) {
      if (this.wsCache.size > MAX_CACHED) this.wsCache.clear();
      const rows = this.db.prepare("SELECT key, value FROM workspace_settings WHERE workspace_id = ?").all(wsId) as { key: string; value: string }[];
      o = new Map(rows.filter((r) => SETTINGS_BY_KEY.get(r.key)?.scope === "workspace").map((r) => [r.key, JSON.parse(r.value)]));
      this.wsCache.set(wsId, o);
    }
    return o;
  }

  private userOverrides(userId: string): Overrides {
    let o = this.userCache.get(userId);
    if (!o) {
      if (this.userCache.size > MAX_CACHED) this.userCache.clear();
      const rows = this.db.prepare("SELECT key, value, encrypted FROM user_settings WHERE user_id = ?").all(userId) as { key: string; value: string; encrypted: number }[];
      o = new Map();
      for (const r of rows) {
        if (SETTINGS_BY_KEY.get(r.key)?.scope !== "user") continue;
        try {
          o.set(r.key, JSON.parse(r.encrypted ? decrypt(r.value, this.secret, userAad(userId, r.key)) : r.value));
        } catch {
          // segredo que não decifra (APP_SECRET trocado): trata como não definido.
        }
      }
      this.userCache.set(userId, o);
    }
    return o;
  }

  /** Configurações vistas pelo motor de um workspace: a sobrescrita do workspace ou o valor da instância. */
  forWorkspace(wsId: string): SettingsReader {
    return reader((key) => {
      const o = this.wsOverrides(wsId);
      const value = o.has(key) ? o.get(key) : this.get(key);
      // A escala de volume respeita o teto da instância.
      if (key === "data.scale") return Math.min(value as number, this.num("limits.maxDataScale"));
      return value;
    });
  }

  /**
   * Configurações vistas por um usuário (IA). Sem valor próprio, herda o da instância só se inheritInstance
   * (admin, ou chave compartilhada); senão fica no padrão, e a chave da instância não vaza.
   */
  forUser(userId: string, inheritInstance: boolean): SettingsReader {
    return reader((key) => {
      const def = SETTINGS_BY_KEY.get(key);
      if (!def || scopeOf(def) !== "user") return this.get(key);
      const o = this.userOverrides(userId);
      if (o.has(key)) return o.get(key);
      // A chave OpenAI da instância nunca vai para uma base URL escolhida pelo usuário.
      if (key === "ai.openaiApiKey" && o.has("ai.openaiBaseUrl")) return def.default;
      return inheritInstance ? this.get(key) : def.default;
    });
  }

  private validate(key: string, value: unknown, scope: SettingScope): { def: SettingDef; json: string } {
    const def = SETTINGS_BY_KEY.get(key);
    if (!def) throw badRequest(`Configuração desconhecida: ${key}`);
    if (scope !== "instance" && scopeOf(def) !== scope) throw badRequest(`${def.label} não pode ser mudada aqui.`);
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) throw badRequest(`Valor inválido para ${def.label}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
    return { def, json: JSON.stringify(parsed.data) };
  }

  setWorkspace(wsId: string, key: string, value: unknown): void {
    const { json } = this.validate(key, value, "workspace");
    this.db
      .prepare("INSERT INTO workspace_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(wsId, key, json, now());
    this.wsCache.delete(wsId);
  }

  resetWorkspace(wsId: string, key: string): void {
    this.db.prepare("DELETE FROM workspace_settings WHERE workspace_id = ? AND key = ?").run(wsId, key);
    this.wsCache.delete(wsId);
  }

  /** opts.isAdmin: só admin escolhe base URL fora da lista permitida (evita SSRF para a rede interna). */
  setUser(userId: string, key: string, value: unknown, opts: { isAdmin: boolean }): void {
    const { def, json } = this.validate(key, value, "user");
    if (key === "ai.openaiBaseUrl" && !opts.isAdmin) {
      const wanted = normalizeUrl(String(value));
      const allowed = this.str("ai.userBaseUrls").split(",").map(normalizeUrl).filter(Boolean);
      if (!allowed.includes(wanted)) throw badRequest(`Base URL não permitida. Opções: ${allowed.join(", ") || "nenhuma (peça ao admin)"}.`);
    }
    const isSecret = def.type === "secret";
    this.db
      .prepare("INSERT INTO user_settings (user_id, key, value, encrypted, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, encrypted = excluded.encrypted, updated_at = excluded.updated_at")
      .run(userId, key, isSecret ? encrypt(json, this.secret, userAad(userId, key)) : json, isSecret ? 1 : 0, now());
    this.userCache.delete(userId);
  }

  resetUser(userId: string, key: string): void {
    this.db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = ?").run(userId, key);
    this.userCache.delete(userId);
  }

  /** Esquece caches de quem foi excluído. */
  forget(ids: { wsId?: string; userId?: string }): void {
    if (ids.wsId) this.wsCache.delete(ids.wsId);
    if (ids.userId) this.userCache.delete(ids.userId);
  }

  // ---------- Instância ----------

  set(key: string, value: unknown, userId?: string): void {
    const { def, json } = this.validate(key, value, "instance");
    const isSecret = def.type === "secret";
    this.db
      .prepare(
        `INSERT INTO settings (key, value, encrypted, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, encrypted = excluded.encrypted, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
      .run(key, isSecret ? encrypt(json, this.secret) : json, isSecret ? 1 : 0, userId ?? null, now());
    this.reload();
    for (const fn of this.listeners) fn(key);
  }

  /** Apaga o valor salvo na tela: volta para env ou padrão. */
  reset(key: string): void {
    this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    this.reload();
    for (const fn of this.listeners) fn(key);
  }

  private view(def: SettingDef, value: unknown, source: SettingSource, fallback: unknown): SettingView {
    const secret = def.type === "secret";
    return {
      key: def.key,
      group: def.group,
      label: def.label,
      description: def.description,
      type: def.type,
      scope: scopeOf(def),
      options: def.options,
      placeholder: def.placeholder,
      restart: Boolean(def.restart),
      env: def.env,
      source,
      value: secret ? (value ? "••••••••" : "") : value,
      default: secret ? "" : fallback,
      ...(secret ? { isSet: Boolean(value) } : {}),
    };
  }

  /** Configurações da instância (tela de admin). Para as de workspace/usuário, é o valor padrão das contas. */
  list(): { groups: typeof GROUPS; settings: SettingView[] } {
    const settings = SETTINGS.map((def) => {
      const { value, source } = this.cache.get(def.key)!;
      return this.view(def, value, source, def.default);
    });
    return { groups: GROUPS, settings };
  }

  /** Configurações que um usuário pode mudar em Minha conta: as do seu workspace e as suas (IA). */
  listAccount(wsId: string, userId: string, inheritInstance: boolean): { groups: typeof GROUPS; settings: SettingView[] } {
    const ws = this.wsOverrides(wsId);
    const user = this.userOverrides(userId);
    const settings: SettingView[] = [];
    for (const def of SETTINGS) {
      const scope = scopeOf(def);
      if (scope === "workspace") {
        const inherited = this.get(def.key);
        settings.push(ws.has(def.key) ? this.view(def, ws.get(def.key), "ui", inherited) : this.view(def, inherited, "instance", inherited));
      } else if (scope === "user") {
        const inherited = inheritInstance ? this.get(def.key) : def.default;
        if (user.has(def.key)) settings.push(this.view(def, user.get(def.key), "ui", def.type === "secret" ? "" : inherited));
        else settings.push(this.view(def, inherited, inheritInstance ? "instance" : "default", inherited));
      }
    }
    const used = new Set(settings.map((s) => s.group));
    return { groups: GROUPS.filter((g) => used.has(g.id)), settings };
  }

  /** Configuração atual como .env (segredos só se pedido explicitamente). */
  exportEnv(includeSecrets = false): string {
    const lines = ["# Exportado do Mock API. Valores da tela viram valores iniciais via env.", ""];
    for (const group of GROUPS) {
      const defs = SETTINGS.filter((d) => d.group === group.id && d.env);
      if (!defs.length) continue;
      lines.push(`# ${group.label}`);
      for (const def of defs) {
        const value = this.get(def.key);
        if (def.type === "secret" && !includeSecrets) {
          lines.push(`${def.env}=`);
          continue;
        }
        const text = typeof value === "string" ? value : JSON.stringify(value);
        lines.push(`${def.env}=${/[\s#"']/.test(text) ? JSON.stringify(text) : text}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }
}

const userAad = (userId: string, key: string) => `user:${userId}:${key}`;
const normalizeUrl = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
