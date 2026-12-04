// Handle do workspace: o nome público que aparece nas URLs (/api/v1/w/<handle>/...).
import { slugify } from "./util.ts";

export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

/** Nomes que colidem com rotas, páginas ou que confundem quem lê a URL. */
export const RESERVED_HANDLES = new Set([
  "admin", "administrador", "api", "w", "docs", "openapi", "health", "auth", "setup", "login", "logout",
  "cadastro", "signup", "convite", "invite", "conta", "account", "static", "assets", "www", "root", "system",
  "sistema", "me", "settings", "configuracoes", "usuarios", "users", "modulos", "modules", "mock", "mock-api",
  "suporte", "support", "help", "ajuda", "status", "app", "painel", "null", "undefined", "anonymous", "anonimo",
]);

export function handleProblem(handle: string): string | null {
  if (!HANDLE_RE.test(handle)) return "use de 3 a 32 caracteres: minúsculas, números e hífen (sem começar ou terminar com hífen)";
  if (handle.includes("--")) return "não use dois hífens seguidos";
  if (RESERVED_HANDLES.has(handle)) return `"${handle}" é reservado`;
  return null;
}

/** Sugere um handle livre a partir de um texto (ex.: parte local do e-mail). */
export function suggestHandle(source: string, taken: (h: string) => boolean): string {
  let base = slugify(source).replace(/-{2,}/g, "-").slice(0, 28).replace(/^-+|-+$/g, "");
  if (base.length < 3) base = `${base || "user"}-ws`.replace(/^-+/, "");
  if (!HANDLE_RE.test(base)) base = "workspace";
  const ok = (h: string) => !RESERVED_HANDLES.has(h) && !taken(h);
  if (ok(base)) return base;
  for (let i = 2; i < 10_000; i++) {
    const h = `${base}-${i}`;
    if (ok(h)) return h;
  }
  throw new Error("não foi possível sugerir um handle livre");
}
