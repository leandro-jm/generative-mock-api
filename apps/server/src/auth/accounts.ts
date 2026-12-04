// Criação e exclusão de contas: usuário + workspace numa transação só. Usado pelo primeiro acesso, pelo cadastro,
// pelos convites, pelo admin e pelo próprio dono (excluir a conta).
import type { Db } from "../db/index.ts";
import { tx } from "../db/index.ts";
import { HttpError, badRequest, conflict } from "../lib/errors.ts";
import { handleProblem, suggestHandle } from "../lib/handles.ts";
import { id as newId } from "../lib/util.ts";
import type { SettingsService } from "../settings/service.ts";
import type { Workspace, WorkspacesService } from "../workspaces/service.ts";
import type { InvitesService } from "./invites.ts";
import { hashPassword } from "./password.ts";
import { checkPassword } from "./password-policy.ts";
import type { Role } from "./types.ts";
import type { User, UsersService } from "./users.ts";

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  /** Vazio: sugere a partir do e-mail. */
  handle?: string;
  role: Role;
  /** Token de convite: consumido na mesma transação; o papel e o e-mail (se travado) vêm dele. */
  inviteToken?: string;
}

/** Mensagem única para e-mail em uso e convite inválido no cadastro público (não confirma quem tem conta). */
const SIGNUP_REJECTED = "Não foi possível criar a conta com estes dados. Se você já tem conta, entre; se usou um convite, peça outro.";

export class AccountsService {
  private db: Db;
  private users: UsersService;
  private workspaces: WorkspacesService;
  private invites: InvitesService;
  private settings: SettingsService;

  constructor(db: Db, deps: { users: UsersService; workspaces: WorkspacesService; invites: InvitesService; settings: SettingsService }) {
    this.db = db;
    this.users = deps.users;
    this.workspaces = deps.workspaces;
    this.invites = deps.invites;
    this.settings = deps.settings;
  }

  /** Valida um handle escolhido (400 com o motivo). */
  checkHandle(handle: string): string {
    const h = handle.trim().toLowerCase();
    const problem = handleProblem(h);
    if (problem) throw badRequest(`Handle inválido: ${problem}.`, { errors: [{ field: "handle", message: problem }] });
    return h;
  }

  checkPassword(password: string, ctx: { email?: string; handle?: string }): void {
    checkPassword(password, { min: this.settings.num("auth.minPasswordLength"), ...ctx });
  }

  /** opts.generic: no cadastro público, conflitos de e-mail viram mensagem genérica. */
  /** opts.firstUser: primeiro acesso; falha se outro cadastro chegou antes (checado dentro da transação). */
  async register(input: RegisterInput, opts: { generic?: boolean; firstUser?: boolean } = {}): Promise<{ user: User; workspace: Workspace }> {
    const email = input.email.trim().toLowerCase();
    const handle = input.handle?.trim() ? this.checkHandle(input.handle) : suggestHandle(email.split("@")[0] ?? "", (h) => this.workspaces.handleTaken(h));
    this.checkPassword(input.password, { email, handle });
    // scrypt fora da transação: não segura o lock do banco enquanto calcula.
    const passwordHash = await hashPassword(input.password);
    const userId = newId();
    return tx(this.db, () => {
      if (opts.firstUser && this.users.count() > 0) throw conflict("O primeiro acesso já foi feito. Entre com seu usuário.");
      let role = input.role;
      if (input.inviteToken !== undefined) {
        const invite = this.invites.peek(input.inviteToken);
        if (!invite) throw new HttpError(403, "Convite inválido", opts.generic ? SIGNUP_REJECTED : "Convite inválido, expirado ou já usado.");
        if (invite.email && invite.email !== email) throw new HttpError(403, "Convite inválido", "Este convite é para outro e-mail.");
        role = invite.role;
      }
      if (this.users.emailTaken(email)) throw opts.generic ? new HttpError(409, "Conflito", SIGNUP_REJECTED) : conflict("Já existe um usuário com este e-mail.", { field: "email" });
      const user = this.users.insert({ id: userId, name: input.name, email, passwordHash, role });
      const workspace = this.workspaces.insert(user.id, handle);
      // Consumo atômico: se outro cadastro usou o link no meio do caminho, desfaz tudo.
      if (input.inviteToken !== undefined && !this.invites.consume(input.inviteToken, user.id)) {
        throw new HttpError(403, "Convite inválido", opts.generic ? SIGNUP_REJECTED : "Convite inválido, expirado ou já usado.");
      }
      return { user, workspace };
    });
  }

  /**
   * Exclui a conta: usuário, workspace e tudo em cascata (módulos, registros, planos, chaves, sessões, configurações).
   * Apagar e pôr o handle em quarentena vão na mesma transação: se um falhar, nada muda (nunca fica um handle
   * livre de uma conta que sumiu). Devolve o handle que saiu de uso.
   */
  remove(userId: string): { handle: string | null } {
    const ws = this.workspaces.byOwner(userId);
    tx(this.db, () => {
      this.users.remove(userId);
      if (ws) this.workspaces.retire(ws.handle);
    });
    if (ws) this.workspaces.evict(ws.id);
    this.settings.forget({ userId });
    return { handle: ws?.handle ?? null };
  }
}
