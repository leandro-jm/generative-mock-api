// Regras de senha: tamanho mínimo configurável, teto (scrypt com entrada gigante é caro) e senhas óbvias.
import { badRequest } from "../lib/errors.ts";

export const MAX_PASSWORD = 256;

const COMMON = new Set([
  "1234567890", "12345678910", "123456789012", "0123456789", "0987654321", "1111111111", "1234512345",
  "password", "password1", "password12", "password123", "passw0rd123", "qwertyuiop", "qwerty12345", "qwerty123456",
  "senha12345", "senha123456", "senhasenha", "minhasenha", "minhasenha123", "mudar12345", "mudar123456",
  "abc1234567", "abcdefghij", "iloveyou12", "admin12345", "admin123456", "administrador", "mockapi123",
  "changeme123", "letmein1234", "welcome123", "bemvindo123", "brasil1234", "flamengo123", "corinthians",
]);

/** Lança 400 com a primeira regra violada. */
export function checkPassword(password: string, opts: { min: number; email?: string; handle?: string }): void {
  if (password.length < opts.min) throw badRequest(`A senha precisa de pelo menos ${opts.min} caracteres.`);
  if (password.length > MAX_PASSWORD) throw badRequest(`A senha pode ter no máximo ${MAX_PASSWORD} caracteres.`);
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) throw badRequest("Essa senha é comum demais. Escolha outra.");
  const local = opts.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) throw badRequest("A senha não pode conter o seu e-mail.");
  if (opts.handle && opts.handle.length >= 4 && lower.includes(opts.handle.toLowerCase())) throw badRequest("A senha não pode conter o seu handle.");
}
