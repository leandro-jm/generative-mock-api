import type { Db } from "../db/index.ts";
import { now } from "../db/index.ts";
import { conflict, notFound } from "../lib/errors.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import type { Role } from "./types.ts";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  last_login_at: string | null;
  password_changed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface UserRow extends Omit<User, "active"> {
  active: number;
  password_hash: string;
}

const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, email: r.email, role: r.role, active: Boolean(r.active), last_login_at: r.last_login_at ?? null, password_changed_at: r.password_changed_at ?? null, created_at: r.created_at, updated_at: r.updated_at });

// Hash de uma senha qualquer: o login confere contra ele quando o e-mail não existe, para o tempo de resposta
// não revelar quais e-mails têm conta.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword("senha-que-ninguem-usa-0000"));

export class UsersService {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  }

  list(): User[] {
    return (this.db.prepare("SELECT * FROM users ORDER BY created_at").all() as unknown as UserRow[]).map(toUser);
  }

  get(userId: string): User | undefined {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as UserRow | undefined;
    return row ? toUser(row) : undefined;
  }

  emailTaken(email: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM users WHERE email = ?").get(email.trim().toLowerCase()));
  }

  /** Grava o usuário com a senha já validada e com hash (use AccountsService.register, que cria também o workspace). */
  insert(input: { id: string; name: string; email: string; passwordHash: string; role: Role }): User {
    const ts = now();
    this.db
      .prepare("INSERT INTO users (id, name, email, password_hash, role, active, password_changed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)")
      .run(input.id, input.name.trim(), input.email.trim().toLowerCase(), input.passwordHash, input.role, ts, ts, ts);
    return this.get(input.id)!;
  }

  touchLogin(userId: string): void {
    this.db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(now(), userId);
  }

  /** A senha, se vier, já deve ter passado por checkPassword. Trocar a senha ou desativar derruba as sessões. */
  async update(userId: string, patch: { name?: string; role?: Role; active?: boolean; password?: string }): Promise<User> {
    const user = this.get(userId);
    if (!user) throw notFound("Usuário não encontrado.");
    const demoting = (patch.role && patch.role !== "admin") || patch.active === false;
    if (user.role === "admin" && demoting && this.activeAdmins() <= 1) throw conflict("Precisa existir pelo menos um admin ativo.");
    const ts = now();
    if (patch.name !== undefined) this.db.prepare("UPDATE users SET name = ?, updated_at = ? WHERE id = ?").run(patch.name.trim(), ts, userId);
    if (patch.role !== undefined) this.db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(patch.role, ts, userId);
    if (patch.active !== undefined) {
      this.db.prepare("UPDATE users SET active = ?, updated_at = ? WHERE id = ?").run(patch.active ? 1 : 0, ts, userId);
      if (!patch.active) this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    }
    if (patch.password !== undefined) {
      this.db.prepare("UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?").run(await hashPassword(patch.password), ts, ts, userId);
      this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    }
    return this.get(userId)!;
  }

  remove(userId: string): void {
    const user = this.get(userId);
    if (!user) throw notFound("Usuário não encontrado.");
    if (user.role === "admin" && user.active && this.activeAdmins() <= 1) throw conflict("Não dá para excluir o último admin.");
    this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  }

  /** Sempre roda o scrypt (com um hash falso se o e-mail não existe): o tempo não revela quem tem conta. */
  async authenticate(email: string, password: string): Promise<User | undefined> {
    const row = this.db.prepare("SELECT * FROM users WHERE email = ?").get(email.trim().toLowerCase()) as UserRow | undefined;
    const ok = await verifyPassword(password, row?.password_hash ?? (await getDummyHash()));
    if (!row || !row.active || !ok) return undefined;
    return toUser(row);
  }

  activeAdmins(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get() as { n: number }).n;
  }
}
