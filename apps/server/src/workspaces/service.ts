// Workspaces: cada conta tem o seu, com módulos, registros, planos e configurações isolados.
// O escopo (store, registry, planos, settings) é montado sob demanda e fica num cache LRU.
import type { Db } from "../db/index.ts";
import { now } from "../db/index.ts";
import { conflict, notFound } from "../lib/errors.ts";
import { id as newId } from "../lib/util.ts";
import type { SettingsReader, SettingsService } from "../settings/service.ts";
import { Store } from "../engine/store.ts";
import { ModuleRegistry } from "../engine/registry.ts";
import { PlansService } from "../engine/plans.ts";
import { makeFaker } from "../engine/datagen.ts";
import type { BuiltinModule, EngineContext } from "../engine/types.ts";

export interface Workspace {
  id: string;
  handle: string;
  owner_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceScope {
  id: string;
  handle: string;
  ownerId: string;
  /** Prefixo canônico das APIs mockadas do workspace. */
  apiPrefix: string;
  store: Store;
  registry: ModuleRegistry;
  plans: PlansService;
  settings: SettingsReader;
  engine: EngineContext;
}

const MAX_SCOPES = 100;
/** Handle de conta excluída ou renomeada fica em quarentena: ninguém assume as URLs (e os clientes) de outra pessoa. */
export const HANDLE_QUARANTINE_DAYS = 30;

export const apiPrefixOf = (handle: string) => `/api/v1/w/${handle}`;

export class WorkspacesService {
  private db: Db;
  private settings: SettingsService;
  private builtins: Map<string, BuiltinModule>;
  private scopes = new Map<string, WorkspaceScope>();

  constructor(db: Db, settings: SettingsService, builtins: BuiltinModule[]) {
    this.db = db;
    this.settings = settings;
    this.builtins = new Map(builtins.map((b) => [b.def.slug, b]));
  }

  allBuiltins(): BuiltinModule[] {
    return [...this.builtins.values()];
  }

  get(wsId: string): Workspace | undefined {
    return this.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(wsId) as Workspace | undefined;
  }

  byHandle(handle: string): Workspace | undefined {
    return this.db.prepare("SELECT * FROM workspaces WHERE handle = ?").get(handle.toLowerCase()) as Workspace | undefined;
  }

  byOwner(userId: string): Workspace | undefined {
    return this.db.prepare("SELECT * FROM workspaces WHERE owner_user_id = ?").get(userId) as Workspace | undefined;
  }

  /** Em uso ou em quarentena. */
  handleTaken(handle: string): boolean {
    const h = handle.toLowerCase();
    if (this.db.prepare("SELECT 1 FROM workspaces WHERE handle = ?").get(h)) return true;
    const since = new Date(Date.now() - HANDLE_QUARANTINE_DAYS * 86_400_000).toISOString();
    return Boolean(this.db.prepare("SELECT 1 FROM retired_handles WHERE handle = ? AND retired_at > ?").get(h, since));
  }

  /** Guarda o handle que saiu de uso (conta excluída ou renomeada). */
  retire(handle: string): void {
    this.db.prepare("INSERT INTO retired_handles (handle, retired_at) VALUES (?, ?) ON CONFLICT(handle) DO UPDATE SET retired_at = excluded.retired_at").run(handle.toLowerCase(), now());
  }

  /** Cria o workspace de um usuário (o handle já deve ter sido validado). Chame dentro da transação do cadastro. */
  insert(ownerId: string, handle: string): Workspace {
    if (this.handleTaken(handle)) throw conflict(`O handle "${handle}" já está em uso.`, { field: "handle" });
    const ts = now();
    const wsId = newId();
    this.db.prepare("INSERT INTO workspaces (id, handle, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(wsId, handle.toLowerCase(), ownerId, ts, ts);
    return this.get(wsId)!;
  }

  /** Troca o handle (só admin): as URLs antigas deixam de funcionar. */
  rename(wsId: string, handle: string): Workspace {
    const ws = this.get(wsId);
    if (!ws) throw notFound("Workspace não encontrado.");
    if (ws.handle === handle) return ws;
    if (this.handleTaken(handle)) throw conflict(`O handle "${handle}" já está em uso.`, { field: "handle" });
    this.db.prepare("UPDATE workspaces SET handle = ?, updated_at = ? WHERE id = ?").run(handle.toLowerCase(), now(), wsId);
    this.retire(ws.handle);
    this.evict(wsId);
    return this.get(wsId)!;
  }

  /** Workspace servido pelas rotas antigas /api/v1/<módulo>: o do admin ativo mais antigo. */
  legacy(): Workspace | undefined {
    return this.db
      .prepare("SELECT w.* FROM workspaces w JOIN users u ON u.id = w.owner_user_id WHERE u.role = 'admin' AND u.active = 1 ORDER BY u.created_at, u.rowid LIMIT 1")
      .get() as Workspace | undefined;
  }

  /** O dono é admin e a instância isenta admins das cotas. */
  private exempt(ownerId: string): boolean {
    if (!this.settings.bool("limits.exemptAdmins")) return false;
    const row = this.db.prepare("SELECT role FROM users WHERE id = ?").get(ownerId) as { role: string } | undefined;
    return row?.role === "admin";
  }

  /** Cota da instância para o dono do workspace (null = sem limite). */
  quota(ownerId: string, key: "limits.maxModules" | "limits.maxRecordsPerWorkspace" | "limits.maxRecordKb" | "limits.maxWorkspaceMb" | "limits.maxApiKeys" | "limits.aiGenerationsPerHour"): number | null {
    if (this.exempt(ownerId)) return null;
    return this.settings.num(key) || null;
  }

  /**
   * Escopo do workspace. cache=false monta sem guardar no LRU (requisições ainda não autorizadas não expulsam
   * os escopos de quem usa de verdade); depois de autorizar, remember() guarda.
   */
  scope(ws: Workspace, cache = true): WorkspaceScope {
    const hit = this.scopes.get(ws.id);
    if (hit && hit.handle === ws.handle) {
      if (cache) this.remember(hit);
      return hit;
    }
    const settings = this.settings.forWorkspace(ws.id);
    const owner = ws.owner_user_id;
    const store = new Store(this.db, ws.id, () => ({ records: this.quota(owner, "limits.maxRecordsPerWorkspace"), recordKb: this.quota(owner, "limits.maxRecordKb"), workspaceMb: this.quota(owner, "limits.maxWorkspaceMb") }));
    const engine: EngineContext = { store, settings, faker: (seed) => makeFaker(settings.str("data.locale"), seed ?? settings.num("data.seed")) };
    const apiPrefix = apiPrefixOf(ws.handle);
    const scope: WorkspaceScope = {
      id: ws.id,
      handle: ws.handle,
      ownerId: ws.owner_user_id,
      apiPrefix,
      store,
      registry: new ModuleRegistry(this.db, engine, this.builtins, ws.id, () => this.quota(ws.owner_user_id, "limits.maxModules")),
      plans: new PlansService(this.db, engine, ws.id, apiPrefix),
      settings,
      engine,
    };
    if (cache) this.remember(scope);
    return scope;
  }

  /** Guarda (ou renova, LRU) o escopo no cache. */
  remember(scope: WorkspaceScope): void {
    const hit = this.scopes.get(scope.id);
    if (hit && hit !== scope) return; // já tem um (montado por outra requisição): fica o primeiro
    this.scopes.delete(scope.id);
    if (this.scopes.size >= MAX_SCOPES) this.scopes.delete(this.scopes.keys().next().value!);
    this.scopes.set(scope.id, scope);
  }

  /** Esquece o escopo em memória (workspace excluído ou renomeado). */
  evict(wsId: string): void {
    this.scopes.delete(wsId);
    this.settings.forget({ wsId });
  }

  /** Total de módulos ligados na instância (health). */
  enabledModules(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM modules WHERE enabled = 1").get() as { n: number }).n;
  }
}
