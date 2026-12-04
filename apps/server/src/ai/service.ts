// Gera módulos a partir de prompts: chama o provedor, converte, valida, corrige uma vez se preciso e monta a prévia.
import type { SettingsReader, SettingsService } from "../settings/service.ts";
import { HttpError } from "../lib/errors.ts";
import { checkModuleDef } from "../engine/def-schema.ts";
import { dependencyOrder, genRecord, makeFaker } from "../engine/datagen.ts";
import { viewCoverage } from "../engine/registry.ts";
import type { ModuleDef } from "../engine/types.ts";
import { anthropicProvider, openaiProvider, type AiProvider, type ChatTurn } from "./providers.ts";
import { toModuleDef } from "./output-schema.ts";
import { SYSTEM_PROMPT, refinePrompt, repairPrompt, userPrompt } from "./prompt.ts";

export interface GenerateInput {
  prompt: string;
  /** Conversa anterior (para refinar). */
  history?: ChatTurn[];
  /** Módulo atual, quando refinando. */
  previous?: ModuleDef;
}

export interface GenerateOutput {
  definition: ModuleDef;
  counts: Record<string, number>;
  coverage: Record<string, boolean>;
  preview: Record<string, Record<string, unknown>[]>;
  history: ChatTurn[];
  model: string;
  provider: string;
  usage: { inputTokens: number; outputTokens: number };
  repaired: boolean;
}

/** Registros de exemplo gerados em memória (não grava nada). */
export function previewRecords(def: ModuleDef, locale: string, perResource = 4): Record<string, Record<string, unknown>[]> {
  const f = makeFaker(locale, 7);
  const ids = new Map(def.resources.map((r) => [r.slug, Array.from({ length: perResource }, (_, i) => i + 1)]));
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const r of dependencyOrder(def.resources)) {
    out[r.slug] = Array.from({ length: perResource }, (_, i) => ({ id: i + 1, ...genRecord(f, r, { ids, index: i, self: {} }) }));
  }
  return out;
}

/**
 * Geração por IA. Cada chamada recebe as configurações de quem pede (BYOK): a chave do usuário ou, se ele não
 * tiver, a da instância só para admins (ou para todos, com ai.shareInstanceKey).
 */
export class AiService {
  private settings: SettingsService;
  private usage = new Map<string, number[]>();
  /** Provedor falso injetado em testes. */
  override?: AiProvider;

  constructor(settings: SettingsService) {
    this.settings = settings;
  }

  /** Configurações de IA vistas por um usuário. */
  readerFor(userId: string, role: string): SettingsReader {
    return this.settings.forUser(userId, role === "admin" || this.settings.bool("ai.shareInstanceKey"));
  }

  provider(s: SettingsReader): AiProvider {
    if (this.override) return this.override;
    return s.str("ai.provider") === "openai" ? openaiProvider(s) : anthropicProvider(s);
  }

  status(s: SettingsReader) {
    const p = s.str("ai.provider");
    const configured = Boolean(this.override) || (p === "openai" ? Boolean(s.str("ai.openaiModel")) : Boolean(s.str("ai.anthropicApiKey")));
    return { provider: p, configured, model: p === "openai" ? s.str("ai.openaiModel") : s.str("ai.anthropicModel") };
  }

  async test(s: SettingsReader): Promise<string> {
    return this.provider(s).test();
  }

  /** Conta uma geração do usuário na última hora; 429 acima do limite (null = sem limite). */
  consume(userId: string, limit: number | null): void {
    const t = Date.now();
    const recent = (this.usage.get(userId) ?? []).filter((x) => t - x < 3600_000);
    if (limit && recent.length >= limit) {
      const wait = Math.ceil((recent[0] + 3600_000 - t) / 60_000);
      throw new HttpError(429, "Muitas requisições", `Limite de ${limit} gerações de IA por hora. Tente de novo em ${wait} min.`);
    }
    if (this.usage.size > 10_000) this.usage.clear();
    this.usage.set(userId, [...recent, t]);
  }

  /** s: configurações de IA do usuário; locale: idioma dos dados do workspace. */
  async generate(s: SettingsReader, input: GenerateInput & { locale: string }): Promise<GenerateOutput> {
    if (!input.prompt?.trim()) throw new HttpError(400, "Requisição inválida", "Escreva o prompt.");
    const provider = this.provider(s);
    const locale = input.locale;
    const turns: ChatTurn[] = input.history?.length
      ? [...input.history, { role: "user", content: refinePrompt(input.prompt) }]
      : input.previous
        ? [{ role: "user", content: userPrompt("Use o módulo abaixo como ponto de partida.", locale) }, { role: "assistant", content: JSON.stringify(input.previous) }, { role: "user", content: refinePrompt(input.prompt) }]
        : [{ role: "user", content: userPrompt(input.prompt, locale) }];

    let result = await provider.generate(SYSTEM_PROMPT, turns);
    let usage = { ...result.usage };
    let repaired = false;
    let converted = toModuleDef(result.module);
    let def: ModuleDef;
    try {
      def = checkModuleDef(converted.def);
    } catch (err) {
      // Uma rodada de correção com a lista de problemas.
      const problems = ((err as HttpError).extra?.errors as { field: string; message: string }[] | undefined)?.map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)) ?? [String(err)];
      turns.push({ role: "assistant", content: JSON.stringify(result.module) }, { role: "user", content: repairPrompt(problems) });
      result = await provider.generate(SYSTEM_PROMPT, turns);
      usage = { inputTokens: usage.inputTokens + result.usage.inputTokens, outputTokens: usage.outputTokens + result.usage.outputTokens };
      converted = toModuleDef(result.module);
      def = checkModuleDef(converted.def);
      repaired = true;
    }
    const max = s.num("ai.maxRecords");
    const fallback = s.num("ai.defaultRecords");
    const counts = Object.fromEntries(def.resources.map((r) => [r.slug, Math.min(max, converted.counts[r.slug] ?? fallback)]));
    return {
      definition: def,
      counts,
      coverage: viewCoverage(def),
      preview: previewRecords(def, locale),
      history: [...turns, { role: "assistant", content: JSON.stringify(result.module) }],
      model: result.model,
      provider: provider.name,
      usage,
      repaired,
    };
  }
}
