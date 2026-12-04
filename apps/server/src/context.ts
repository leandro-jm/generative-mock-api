import type { Env } from "./env.ts";
import type { Db } from "./db/index.ts";
import type { SettingsService } from "./settings/service.ts";
import type { UsersService } from "./auth/users.ts";
import type { SessionsService } from "./auth/sessions.ts";
import type { ApiKeysService } from "./auth/api-keys.ts";
import type { JwtService } from "./auth/jwt.ts";
import type { InvitesService } from "./auth/invites.ts";
import type { AccountsService } from "./auth/accounts.ts";
import type { LoginThrottle } from "./auth/throttle.ts";
import type { AuditService } from "./audit/service.ts";
import type { WorkspacesService } from "./workspaces/service.ts";
import type { AiService } from "./ai/service.ts";

/** Serviços compartilhados pelas rotas. Os dados das APIs mockadas ficam em workspaces.scope(ws). */
export interface AppContext {
  env: Env;
  db: Db;
  settings: SettingsService;
  users: UsersService;
  sessions: SessionsService;
  apiKeys: ApiKeysService;
  jwt: JwtService;
  invites: InvitesService;
  accounts: AccountsService;
  throttle: LoginThrottle;
  audit: AuditService;
  workspaces: WorkspacesService;
  ai: AiService;
}
