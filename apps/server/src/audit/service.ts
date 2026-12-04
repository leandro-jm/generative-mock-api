// Registro de eventos de segurança (cadastro, login, convites, chaves, configurações). Só o admin lê.
import type { Db } from "../db/index.ts";
import { now } from "../db/index.ts";

export interface AuditEntry {
  id: number;
  at: string;
  actor_user_id: string | null;
  actor_email?: string | null;
  /** E-mail do usuário afetado, quando o alvo é um usuário que ainda existe. */
  target_email?: string | null;
  ip: string | null;
  action: string;
  target: string | null;
  meta: Record<string, unknown> | null;
}

const KEEP_DAYS = 90;

/** Escapa curingas do LIKE. */
const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export class AuditService {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  log(action: string, e: { actor?: string | null; ip?: string | null; target?: string | null; meta?: Record<string, unknown> } = {}): void {
    this.db.prepare("INSERT INTO audit_log (at, actor_user_id, ip, action, target, meta) VALUES (?, ?, ?, ?, ?, ?)").run(now(), e.actor ?? null, e.ip ?? null, action, e.target ?? null, e.meta ? JSON.stringify(e.meta) : null);
  }

  /**
   * Mais recentes primeiro. action filtra pela categoria ("login" pega login, login.fail, login.locked);
   * q procura no e-mail de quem fez ou de quem sofreu a ação, no IP, no alvo e nos detalhes.
   */
  list(opts: { limit?: number; before?: number; action?: string; q?: string } = {}): AuditEntry[] {
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (opts.before) {
      where.push("a.id < ?");
      args.push(opts.before);
    }
    if (opts.action) {
      where.push("(a.action = ? OR a.action LIKE ? ESCAPE '\\')");
      args.push(opts.action, `${like(opts.action)}.%`);
    }
    if (opts.q) {
      const pat = `%${like(opts.q.toLowerCase())}%`;
      const cols = ["lower(coalesce(u.email, ''))", "lower(coalesce(t.email, ''))", "coalesce(a.ip, '')", "lower(coalesce(a.target, ''))", "lower(coalesce(a.meta, ''))"];
      where.push(`(${cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
      args.push(...cols.map(() => pat));
    }
    const rows = this.db
      .prepare(
        `SELECT a.*, u.email AS actor_email, t.email AS target_email FROM audit_log a
         LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN users t ON t.id = a.target
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.id DESC LIMIT ?`,
      )
      .all(...args, limit) as unknown as (Omit<AuditEntry, "meta"> & { meta: string | null })[];
    return rows.map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }));
  }

  purgeOld(): void {
    this.db.prepare("DELETE FROM audit_log WHERE at < ?").run(new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString());
  }
}
