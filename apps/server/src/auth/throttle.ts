// Bloqueio depois de falhas seguidas de login (tela e /auth/token), em duas camadas:
// - e-mail + IP: poucas falhas bloqueiam aquele IP para aquele e-mail (quem erra a senha não tranca o dono fora);
// - só e-mail: muitas falhas (de vários IPs) bloqueiam o e-mail inteiro, contra força bruta distribuída.
// Vale também para e-mails sem conta, e a resposta é a mesma de senha errada (não revela quem existe).
import { sha256 } from "../lib/util.ts";
import type { SettingsReader } from "../settings/service.ts";

const WINDOW_MS = 15 * 60_000;
const MAX_TRACKED = 50_000;
/** O limite global por e-mail é este múltiplo do limite por IP. */
export const GLOBAL_FACTOR = 10;

interface Entry {
  failures: number[];
  lockedUntil: number;
}

export class LoginThrottle {
  private entries = new Map<string, Entry>();
  private settings: SettingsReader;

  constructor(settings: SettingsReader) {
    this.settings = settings;
  }

  private keys(email: string, ip: string) {
    const e = email.trim().toLowerCase();
    return { pair: sha256(`login:${e}|${ip}`), global: sha256(`login:${e}`) };
  }

  private lockedSecs(key: string): number {
    const e = this.entries.get(key);
    if (!e || e.lockedUntil <= Date.now()) return 0;
    return Math.ceil((e.lockedUntil - Date.now()) / 1000);
  }

  /** Segundos até liberar, se bloqueado. */
  lockedFor(email: string, ip: string): number {
    const k = this.keys(email, ip);
    return Math.max(this.lockedSecs(k.pair), this.lockedSecs(k.global));
  }

  private bump(key: string, max: number): void {
    const t = Date.now();
    if (!this.entries.has(key) && this.entries.size >= MAX_TRACKED) this.prune();
    const e = this.entries.get(key) ?? { failures: [], lockedUntil: 0 };
    e.failures = [...e.failures.filter((x) => t - x < WINDOW_MS), t];
    if (e.failures.length >= max) {
      e.lockedUntil = t + this.settings.num("auth.lockoutMinutes") * 60_000;
      e.failures = [];
    }
    this.entries.set(key, e);
  }

  fail(email: string, ip: string): void {
    const max = this.settings.num("auth.loginMaxFailures");
    const k = this.keys(email, ip);
    this.bump(k.pair, max);
    this.bump(k.global, max * GLOBAL_FACTOR);
  }

  /** Login certo limpa o par (o global segue, para não ser zerado por um acerto no meio do ataque). */
  succeed(email: string, ip: string): void {
    this.entries.delete(this.keys(email, ip).pair);
  }

  /** Admin desbloqueia um e-mail (todas as camadas daquele e-mail somem com o tempo; a global some agora). */
  unlock(email: string): void {
    this.entries.delete(this.keys(email, "").global);
  }

  private prune(): void {
    const t = Date.now();
    for (const [k, e] of this.entries) if (e.lockedUntil <= t && e.failures.every((x) => t - x >= WINDOW_MS)) this.entries.delete(k);
    // Ainda cheio (ataque espalhado em muitos e-mails): descarta os mais antigos que não estão bloqueados.
    for (const [k, e] of this.entries) {
      if (this.entries.size < MAX_TRACKED) break;
      if (e.lockedUntil <= t) this.entries.delete(k);
    }
  }
}
