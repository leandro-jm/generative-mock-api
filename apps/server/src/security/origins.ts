// Origens do painel (podem usar o cookie de sessão) e as regras de CSRF e CORS que dependem delas.
import type { FastifyRequest } from "fastify";
import type { SettingsReader } from "../settings/service.ts";
import { HttpError } from "../lib/errors.ts";
import { SESSION_COOKIE, SESSION_COOKIE_HOST } from "../auth/sessions.ts";

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/** Origem do próprio servidor (como o navegador vê), a URL pública e as extras configuradas. */
export function isPanelOrigin(origin: string, req: FastifyRequest, settings: SettingsReader): boolean {
  if (origin === `${req.protocol}://${req.host}`) return true;
  const pub = settings.str("general.publicUrl");
  if (pub && originOf(pub) === origin) return true;
  return settings
    .str("general.panelOrigins")
    .split(",")
    .map((s) => originOf(s.trim()))
    .some((o) => o === origin);
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Caminho decodificado (/%61dmin-api vira /admin-api), para as regras não dependerem da grafia da URL. */
export function pathOf(req: FastifyRequest): string {
  const raw = req.url.split("?")[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** A requisição traz uma credencial que o guard usa no lugar do cookie. */
function usesHeaderCredential(req: FastifyRequest): boolean {
  const key = req.headers["x-api-key"];
  if (typeof key === "string" && key.trim()) return true;
  const auth = req.headers.authorization;
  return typeof auth === "string" && auth.toLowerCase().startsWith("bearer ") && auth.slice(7).trim().length > 0;
}

/**
 * Proteção CSRF para quem se autentica pelo cookie da tela. Vale para métodos que mudam estado, em /admin-api
 * (inclui login, cadastro e primeiro acesso) e em qualquer rota que receba o cookie de sessão sem API key/token.
 * Navegadores mandam Sec-Fetch-Site; sem ele, confere Origin/Referer. Sem nenhum dos três, não é navegador: passa.
 */
export function checkCsrf(req: FastifyRequest, settings: SettingsReader): void {
  if (!UNSAFE.has(req.method)) return;
  // Só pula quem de fato se autentica sem o cookie: X-API-Key ou Bearer com conteúdo (o guard usa estes antes do cookie).
  if (usesHeaderCredential(req)) return;
  const hasCookie = Boolean(req.cookies?.[SESSION_COOKIE] || req.cookies?.[SESSION_COOKIE_HOST]);
  if (!hasCookie && !pathOf(req).startsWith("/admin-api/")) return;
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string") {
    if (site === "same-origin" || site === "none") return;
    // same-site/cross-site: só se a origem for do painel (ex.: Vite em outra porta, listado em Origens do painel).
    const origin = req.headers.origin;
    if (typeof origin === "string" && isPanelOrigin(origin, req, settings)) return;
    throw new HttpError(403, "Acesso negado", "Requisição de outro site bloqueada (proteção CSRF).");
  }
  const origin = (req.headers.origin as string | undefined) ?? (req.headers.referer ? originOf(req.headers.referer as string) ?? undefined : undefined);
  if (!origin || origin === "null") {
    if (req.headers.origin === "null") throw new HttpError(403, "Acesso negado", "Requisição de origem opaca bloqueada (proteção CSRF).");
    return;
  }
  if (!isPanelOrigin(origin, req, settings)) throw new HttpError(403, "Acesso negado", "Requisição de outro site bloqueada (proteção CSRF).");
}

/**
 * CORS: origens do painel recebem credenciais (cookie). As demais, se liberadas em Origens CORS, chamam as APIs
 * mockadas só com API key/token (sem credenciais). /admin-api nunca é liberado para fora do painel.
 */
export function corsFor(req: FastifyRequest, settings: SettingsReader): { origin: string | false; credentials: boolean } {
  const origin = req.headers.origin;
  if (!origin) return { origin: false, credentials: false };
  if (isPanelOrigin(origin, req, settings)) return { origin, credentials: true };
  if (pathOf(req).startsWith("/admin-api")) return { origin: false, credentials: false };
  const allowed = settings.str("general.corsOrigins").split(",").map((s) => s.trim()).filter(Boolean);
  if (allowed.includes("*")) return { origin: "*", credentials: false };
  if (allowed.includes(origin)) return { origin, credentials: false };
  return { origin: false, credentials: false };
}
