// Convites: link de uso único com validade. O banco guarda só o hash do token.
import { randomBytes } from "node:crypto";
import type { Db } from "../db/index.ts";
import { now } from "../db/index.ts";
import { notFound } from "../lib/errors.ts";
import { id as newId, sha256 } from "../lib/util.ts";
import type { Role } from "./types.ts";

export interface Invite {
  id: string;
  email: string | null;
  role: Role;
  note: string | null;
  created_by: string | null;
  created_by_name?: string | null;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
  used_by_email?: string | null;
  revoked_at: string | null;
  created_at: string;
  status: "pending" | "used" | "expired" | "revoked";
}

type Row = Omit<Invite, "status"> & { token_hash: string };

const statusOf = (r: Row): Invite["status"] => (r.revoked_at ? "revoked" : r.used_at ? "used" : r.expires_at <= now() ? "expired" : "pending");
const toInvite = (r: Row): Invite => {
  const { token_hash: _t, ...rest } = r;
  return { ...rest, status: statusOf(r) };
};

export const INVITE_PREFIX = "inv_";

export class InvitesService {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  /** Devolve o token uma única vez. */
  create(input: { email?: string | null; role: Role; note?: string | null; createdBy: string; ttlHours: number }): { invite: Invite; token: string } {
    const token = `${INVITE_PREFIX}${randomBytes(32).toString("base64url")}`;
    const inviteId = newId();
    const expiresAt = new Date(Date.now() + input.ttlHours * 3600_000).toISOString();
    this.db
      .prepare("INSERT INTO invites (id, token_hash, email, role, note, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(inviteId, sha256(token), input.email?.trim().toLowerCase() || null, input.role, input.note?.trim() || null, input.createdBy, expiresAt, now());
    return { invite: this.get(inviteId)!, token };
  }

  get(inviteId: string): Invite | undefined {
    const row = this.db.prepare("SELECT * FROM invites WHERE id = ?").get(inviteId) as Row | undefined;
    return row ? toInvite(row) : undefined;
  }

  list(): Invite[] {
    const rows = this.db
      .prepare("SELECT i.*, c.name AS created_by_name, u.email AS used_by_email FROM invites i LEFT JOIN users c ON c.id = i.created_by LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created_at DESC LIMIT 200")
      .all() as unknown as Row[];
    return rows.map(toInvite);
  }

  revoke(inviteId: string): Invite {
    const res = this.db.prepare("UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND used_at IS NULL").run(now(), inviteId);
    if (!res.changes) throw notFound("Convite não encontrado, já usado ou já revogado.");
    return this.get(inviteId)!;
  }

  /** Convite válido (pendente) para este token, sem consumir. */
  peek(token: string): Invite | undefined {
    if (!token.startsWith(INVITE_PREFIX)) return undefined;
    const row = this.db.prepare("SELECT * FROM invites WHERE token_hash = ?").get(sha256(token)) as Row | undefined;
    return row && statusOf(row) === "pending" ? toInvite(row) : undefined;
  }

  /** Marca como usado de forma atômica: dois cadastros com o mesmo link não passam os dois. Chame dentro da transação do cadastro. */
  consume(token: string, userId: string): boolean {
    if (!token.startsWith(INVITE_PREFIX)) return false;
    const ts = now();
    const res = this.db
      .prepare("UPDATE invites SET used_at = ?, used_by = ? WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?")
      .run(ts, userId, sha256(token), ts);
    return res.changes === 1;
  }
}
