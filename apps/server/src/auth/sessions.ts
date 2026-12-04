import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db/index.ts";
import { now } from "../db/index.ts";
import { id, sha256 } from "../lib/util.ts";

export const SESSION_COOKIE = "mock_session";
/** Em HTTPS o cookie usa o prefixo __Host-: só vale com Secure, Path=/ e sem Domain (não vaza para subdomínios). */
export const SESSION_COOKIE_HOST = "__Host-mock_session";

/** Em HTTPS só vale o __Host-: um subdomínio irmão não consegue plantar um mock_session e logar a vítima na conta dele. */
export function sessionToken(req: FastifyRequest): string | undefined {
  if (req.protocol === "https") return req.cookies?.[SESSION_COOKIE_HOST];
  return req.cookies?.[SESSION_COOKIE];
}

export function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string, expires: Date): void {
  const secure = req.protocol === "https";
  reply.setCookie(secure ? SESSION_COOKIE_HOST : SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "lax", secure, expires });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
  reply.clearCookie(SESSION_COOKIE_HOST, { path: "/", secure: true });
}

// O cookie leva o token; o banco guarda só o hash.
export class SessionsService {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  create(userId: string, ttlHours: number): { token: string; expiresAt: Date } {
    const token = id(32);
    const expiresAt = new Date(Date.now() + ttlHours * 3600_000);
    this.db.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(sha256(token), userId, expiresAt.toISOString(), now());
    return { token, expiresAt };
  }

  resolve(token: string): string | undefined {
    const row = this.db.prepare("SELECT user_id, expires_at FROM sessions WHERE id = ?").get(sha256(token)) as { user_id: string; expires_at: string } | undefined;
    if (!row) return undefined;
    if (row.expires_at < now()) {
      this.destroy(token);
      return undefined;
    }
    return row.user_id;
  }

  destroy(token: string): void {
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(sha256(token));
  }

  purgeExpired(): void {
    this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now());
  }
}
