// Registros de um workspace numa tabela só (dados em JSON), com cache em memória por recurso.
// Cada workspace tem o seu Store: as assinaturas não mudam, e um workspace nunca enxerga outro.
import type { Db } from "../db/index.ts";
import { now, tx } from "../db/index.ts";
import { HttpError } from "../lib/errors.ts";

export interface Rec {
  id: number;
  created_at: string;
  updated_at: string;
  [field: string]: unknown;
}

type Row = { id: number; data: string; created_at: string; updated_at: string };

/** Cotas de um workspace; ausente ou 0 = sem limite. */
export interface StoreQuota {
  records?: number | null;
  recordKb?: number | null;
  workspaceMb?: number | null;
}

/** Máximo de recursos em cache por workspace (evita um workspace segurar memória demais). */
const MAX_CACHED_RESOURCES = 200;

export class Store {
  private cache = new Map<string, Rec[]>();
  db: Db;
  readonly workspaceId: string;
  /** Tetos do workspace (null/0 = sem limite): registros, KB por registro e MB no total. */
  private quota: () => StoreQuota;

  constructor(db: Db, workspaceId: string, quota: () => StoreQuota = () => ({})) {
    this.db = db;
    this.workspaceId = workspaceId;
    this.quota = quota;
  }

  private key(m: string, r: string) {
    return `${m}/${r}`;
  }

  private invalidate(m: string, r?: string) {
    if (r) this.cache.delete(this.key(m, r));
    else for (const k of [...this.cache.keys()]) if (k.startsWith(`${m}/`)) this.cache.delete(k);
  }

  /** Todos os registros (ordem por id). Não mutar o array devolvido. */
  all(m: string, r: string): Rec[] {
    const k = this.key(m, r);
    let rows = this.cache.get(k);
    if (!rows) {
      const raw = this.db.prepare("SELECT id, data, created_at, updated_at FROM records WHERE workspace_id = ? AND module_slug = ? AND resource_slug = ? ORDER BY id").all(this.workspaceId, m, r) as unknown as Row[];
      rows = raw.map((row) => ({ id: row.id, ...JSON.parse(row.data), created_at: row.created_at, updated_at: row.updated_at }));
      if (this.cache.size >= MAX_CACHED_RESOURCES) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(k, rows);
    }
    return rows;
  }

  byId(m: string, r: string): Map<number, Rec> {
    return new Map(this.all(m, r).map((rec) => [rec.id, rec]));
  }

  get(m: string, r: string, id: number): Rec | undefined {
    return this.all(m, r).find((rec) => rec.id === id);
  }

  count(m: string, r: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM records WHERE workspace_id = ? AND module_slug = ? AND resource_slug = ?").get(this.workspaceId, m, r) as { n: number }).n;
  }

  /** Total de registros do workspace. */
  total(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM records WHERE workspace_id = ?").get(this.workspaceId) as { n: number }).n;
  }

  /** Confere as cotas antes de gravar: adding registros novos, com estes JSONs (e o que sai, numa atualização). */
  private checkQuota(adding: number, jsons: string[], replacedBytes = 0): void {
    const q = this.quota();
    if (q.records) {
      const n = this.total();
      if (n + adding > q.records) throw new HttpError(403, "Cota excedida", `O workspace pode ter até ${q.records} registros (tem ${n}; a operação adicionaria ${adding}). Exclua dados ou peça ao admin para aumentar o limite.`, { quota: "records", limit: q.records });
    }
    const sizes = jsons.map((j) => Buffer.byteLength(j));
    if (q.recordKb) {
      const big = Math.max(0, ...sizes);
      if (big > q.recordKb * 1024) throw new HttpError(413, "Registro grande demais", `Um registro pode ter até ${q.recordKb} KB de dados (este tem ${Math.ceil(big / 1024)} KB).`, { quota: "recordKb", limit: q.recordKb });
    }
    if (q.workspaceMb) {
      const used = (this.db.prepare("SELECT COALESCE(SUM(length(data)), 0) AS b FROM records WHERE workspace_id = ?").get(this.workspaceId) as { b: number }).b;
      const next = used - replacedBytes + sizes.reduce((a, b) => a + b, 0);
      if (next > q.workspaceMb * 1024 * 1024) throw new HttpError(403, "Cota excedida", `O workspace pode ter até ${q.workspaceMb} MB de dados. Exclua dados ou peça ao admin para aumentar o limite.`, { quota: "workspaceMb", limit: q.workspaceMb });
    }
  }

  private nextId(m: string, r: string): number {
    return ((this.db.prepare("SELECT MAX(id) AS n FROM records WHERE workspace_id = ? AND module_slug = ? AND resource_slug = ?").get(this.workspaceId, m, r) as { n: number | null }).n ?? 0) + 1;
  }

  insert(m: string, r: string, data: Record<string, unknown>, id?: number): Rec {
    const ts = now();
    const newId = id ?? this.nextId(m, r);
    const { id: _i, created_at: _c, updated_at: _u, ...clean } = data;
    const json = JSON.stringify(clean);
    this.checkQuota(1, [json]);
    this.db.prepare("INSERT INTO records (workspace_id, module_slug, resource_slug, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(this.workspaceId, m, r, newId, json, ts, ts);
    this.invalidate(m, r);
    return { id: newId, ...clean, created_at: ts, updated_at: ts };
  }

  /** Insere muitos de uma vez (seed). Cada item pode trazer id e created_at. */
  bulkInsert(m: string, r: string, items: Record<string, unknown>[]): void {
    const rows = items.map((item) => {
      const { id, created_at, updated_at, ...clean } = item;
      return { id: id as number | undefined, created_at: created_at as string | undefined, updated_at: updated_at as string | undefined, json: JSON.stringify(clean) };
    });
    this.checkQuota(rows.length, rows.map((x) => x.json));
    const stmt = this.db.prepare("INSERT INTO records (workspace_id, module_slug, resource_slug, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    let next = this.nextId(m, r);
    tx(this.db, () => {
      for (const row of rows) {
        const ts = row.created_at ?? now();
        stmt.run(this.workspaceId, m, r, row.id ?? next++, row.json, ts, row.updated_at ?? ts);
      }
    });
    this.invalidate(m, r);
  }

  /** Substitui os dados (PUT) ou mescla (merge=true, PATCH). */
  update(m: string, r: string, id: number, data: Record<string, unknown>, merge: boolean): Rec | undefined {
    const current = this.get(m, r, id);
    if (!current) return undefined;
    const { id: _i, created_at, updated_at: _u, ...base } = current;
    const { id: _i2, created_at: _c2, updated_at: _u2, ...incoming } = data;
    const next = merge ? { ...base, ...incoming } : incoming;
    // Ordena o updated_at mesmo em duas escritas no mesmo milissegundo (o plano usa isso para detectar mudança).
    let ts = now();
    if (ts <= current.updated_at) ts = new Date(new Date(current.updated_at).getTime() + 1).toISOString();
    const json = JSON.stringify(next);
    this.checkQuota(0, [json], Buffer.byteLength(JSON.stringify(base)));
    this.db.prepare("UPDATE records SET data = ?, updated_at = ? WHERE workspace_id = ? AND module_slug = ? AND resource_slug = ? AND id = ?").run(json, ts, this.workspaceId, m, r, id);
    this.invalidate(m, r);
    return { id, ...next, created_at, updated_at: ts };
  }

  delete(m: string, r: string, id: number): boolean {
    const res = this.db.prepare("DELETE FROM records WHERE workspace_id = ? AND module_slug = ? AND resource_slug = ? AND id = ?").run(this.workspaceId, m, r, id);
    this.invalidate(m, r);
    return res.changes > 0;
  }

  clearModule(m: string): void {
    this.db.prepare("DELETE FROM records WHERE workspace_id = ? AND module_slug = ?").run(this.workspaceId, m);
    this.invalidate(m);
  }

  clearResource(m: string, r: string): void {
    this.db.prepare("DELETE FROM records WHERE workspace_id = ? AND module_slug = ? AND resource_slug = ?").run(this.workspaceId, m, r);
    this.invalidate(m, r);
  }

  transaction<T>(fn: () => T): T {
    try {
      return tx(this.db, fn);
    } finally {
      this.cache.clear();
    }
  }
}
