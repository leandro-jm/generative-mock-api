import { createContext, useContext } from "react";
import type { User, Workspace } from "./api";

export interface Session {
  user: User;
  /** Workspace de quem está logado: as APIs mockadas ficam em workspace.apiBase. */
  workspace: Workspace;
  appName: string;
  secretGenerated: boolean;
  minPasswordLength: number;
}

export const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("fora da sessão");
  return s;
}

/** Prefixo das APIs mockadas do workspace logado (/api/v1/w/<handle>). */
export function useApiBase(): string {
  return useSession().workspace.apiBase;
}
