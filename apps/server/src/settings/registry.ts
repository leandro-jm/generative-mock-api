// Catálogo de tudo que se configura na tela. Precedência: valor salvo na UI > variável de ambiente > padrão.
import { z } from "zod";

export type SettingType = "string" | "text" | "number" | "boolean" | "select" | "secret" | "json";

export interface SettingDef {
  key: string;
  group: string;
  label: string;
  description: string;
  type: SettingType;
  default: unknown;
  env?: string;
  options?: { value: string; label: string }[];
  schema: z.ZodType;
  /** Mudança só vale depois de reiniciar o app. */
  restart?: boolean;
  placeholder?: string;
  /**
   * instance: só o admin muda (padrão). workspace: cada workspace pode sobrescrever (o valor da instância é o padrão).
   * user: cada usuário guarda o seu (chaves de IA, BYOK).
   */
  scope?: SettingScope;
}

export type SettingScope = "instance" | "workspace" | "user";

export const GROUPS: { id: string; label: string; description: string }[] = [
  { id: "general", label: "Geral", description: "Identidade e endereço público." },
  { id: "auth", label: "Autenticação", description: "Sessões, tokens, cadastro e proteção contra força bruta." },
  { id: "workspace", label: "Acesso ao workspace", description: "Quem consome as APIs mockadas do workspace sem credencial." },
  { id: "limits", label: "Limites por conta", description: "Cotas que impedem uma conta de esgotar o servidor. 0 desliga o limite." },
  { id: "mock", label: "Comportamento do mock", description: "Latência, erros, paginação e confirmações." },
  { id: "data", label: "Dados", description: "Geração dos dados fictícios." },
  { id: "ai", label: "IA generativa", description: "Provedor usado para gerar endpoints a partir de prompts." },
  { id: "compat", label: "Compatibilidade", description: "Comportamentos mantidos para instalações antigas." },
  { id: "rh", label: "RH Trabalhista", description: "Tabelas usadas nos cálculos (valores ilustrativos)." },
];

const faixa = z.object({ ate: z.number().nullable(), aliquota: z.number(), deducao: z.number().optional() });

function def(d: Omit<SettingDef, "schema"> & { schema?: z.ZodType }): SettingDef {
  const schema =
    d.schema ??
    (d.type === "number"
      ? z.number()
      : d.type === "boolean"
        ? z.boolean()
        : d.type === "select"
          ? z.enum(d.options!.map((o) => o.value) as [string, ...string[]])
          : d.type === "json"
            ? z.unknown()
            : z.string());
  return { ...d, schema };
}

export const SETTINGS: SettingDef[] = [
  def({ key: "general.appName", group: "general", label: "Nome do app", description: "Aparece no topo da tela e no título da documentação.", type: "string", default: "Mock API", env: "APP_NAME" }),
  def({ key: "general.publicUrl", group: "general", label: "URL pública", description: "Endereço com https:// usado em servers do OpenAPI e nas URLs de imagens. Vazio: usa o host da requisição.", type: "string", default: "", env: "PUBLIC_URL", placeholder: "https://mock.exemplo.com", schema: z.union([z.literal(""), z.url()]) }),
  def({ key: "general.corsOrigins", group: "general", label: "Origens CORS", description: "Origens de navegador que podem chamar as APIs mockadas com API key ou token (sem cookie), separadas por vírgula. * libera todas.", type: "string", default: "*", env: "CORS_ORIGINS" }),

  def({ key: "general.panelOrigins", group: "general", label: "Origens do painel", description: "Origens extras (além da URL pública e do próprio host) que podem usar o painel com cookie, separadas por vírgula. Ex.: http://localhost:5173 em dev.", type: "string", default: "", env: "PANEL_ORIGINS" }),

  def({ key: "auth.signup", group: "auth", label: "Cadastro de contas", description: "Fechado: só o admin cria contas. Por convite: precisa de um link de convite. Aberto: qualquer pessoa cria conta em /cadastro.", type: "select", default: "closed", env: "AUTH_SIGNUP", options: [{ value: "closed", label: "Fechado" }, { value: "invite", label: "Por convite" }, { value: "open", label: "Aberto" }] }),
  def({ key: "auth.inviteTtlHours", group: "auth", label: "Validade do convite (h)", description: "Depois disso o link de convite não vale mais.", type: "number", default: 72, env: "INVITE_TTL_HOURS", schema: z.number().int().min(1).max(24 * 30) }),
  def({ key: "auth.minPasswordLength", group: "auth", label: "Tamanho mínimo da senha", description: "Vale para cadastro, convites e troca de senha. Senhas antigas continuam entrando.", type: "number", default: 10, env: "MIN_PASSWORD_LENGTH", schema: z.number().int().min(8).max(128) }),
  def({ key: "auth.loginMaxFailures", group: "auth", label: "Tentativas de login antes do bloqueio", description: "Falhas seguidas no mesmo e-mail em 15 minutos que bloqueiam novas tentativas (tela e /auth/token).", type: "number", default: 5, env: "LOGIN_MAX_FAILURES", schema: z.number().int().min(1).max(100) }),
  def({ key: "auth.lockoutMinutes", group: "auth", label: "Duração do bloqueio (min)", description: "Quanto tempo o e-mail fica bloqueado depois das falhas.", type: "number", default: 15, env: "LOCKOUT_MINUTES", schema: z.number().int().min(1).max(24 * 60) }),
  def({ key: "auth.jwtTtlMinutes", group: "auth", label: "Validade do JWT (min)", description: "Tempo de vida do access_token emitido em POST /api/v1/auth/token.", type: "number", default: 60, env: "JWT_TTL_MINUTES", schema: z.number().int().min(1).max(60 * 24 * 30) }),
  def({ key: "auth.sessionTtlHours", group: "auth", label: "Validade da sessão da tela (h)", description: "Depois disso o usuário precisa entrar de novo.", type: "number", default: 168, env: "SESSION_TTL_HOURS", schema: z.number().int().min(1).max(24 * 90) }),

  def({ key: "workspace.publicAccess", group: "workspace", scope: "workspace", label: "Acesso sem credencial", description: "Desligado: as APIs do workspace exigem API key ou token. Leitura: GET sem credencial. Leitura e escrita: tudo sem credencial (use só em protótipos).", type: "select", default: "off", options: [{ value: "off", label: "Desligado" }, { value: "read", label: "Só leitura" }, { value: "write", label: "Leitura e escrita" }] }),
  def({ key: "auth.publicImages", group: "workspace", scope: "workspace", label: "Imagens públicas", description: "Pôsteres, capas e fotos abrem sem credencial (para usar em <img> fora do painel). Elas mostram o título do registro: ligue só se isso puder ser público.", type: "boolean", default: false, env: "PUBLIC_IMAGES" }),
  def({ key: "auth.publicDocs", group: "workspace", scope: "workspace", label: "Documentação pública", description: "A documentação e a spec OpenAPI do workspace abrem sem login.", type: "boolean", default: false, env: "PUBLIC_DOCS" }),

  def({ key: "limits.maxModules", group: "limits", label: "Módulos por workspace", description: "Inclui os demos instalados.", type: "number", default: 20, env: "LIMIT_MAX_MODULES", schema: z.number().int().min(0) }),
  def({ key: "limits.maxRecordsPerWorkspace", group: "limits", label: "Registros por workspace", description: "Soma de todos os recursos do workspace.", type: "number", default: 50000, env: "LIMIT_MAX_RECORDS", schema: z.number().int().min(0) }),
  def({ key: "limits.maxRecordKb", group: "limits", label: "Tamanho máximo de um registro (KB)", description: "Dados de um registro, em JSON.", type: "number", default: 32, env: "LIMIT_MAX_RECORD_KB", schema: z.number().int().min(0) }),
  def({ key: "limits.maxWorkspaceMb", group: "limits", label: "Tamanho máximo do workspace (MB)", description: "Soma dos dados de todos os registros do workspace.", type: "number", default: 50, env: "LIMIT_MAX_WORKSPACE_MB", schema: z.number().int().min(0) }),
  def({ key: "limits.maxApiKeys", group: "limits", label: "API keys por usuário", description: "Chaves ativas (não revogadas).", type: "number", default: 20, env: "LIMIT_MAX_API_KEYS", schema: z.number().int().min(0) }),
  def({ key: "limits.aiGenerationsPerHour", group: "limits", label: "Gerações de IA por hora", description: "Por usuário.", type: "number", default: 30, env: "LIMIT_AI_PER_HOUR", schema: z.number().int().min(0) }),
  def({ key: "limits.maxDataScale", group: "limits", label: "Escala de volume máxima", description: "Teto para a escala de volume que cada workspace escolhe.", type: "number", default: 2, env: "LIMIT_MAX_DATA_SCALE", schema: z.number().min(0.2).max(10) }),
  def({ key: "limits.apiBodyKb", group: "limits", label: "Tamanho máximo do corpo (KB)", description: "Corpo aceito nas APIs mockadas.", type: "number", default: 512, env: "LIMIT_API_BODY_KB", restart: true, schema: z.number().int().min(1).max(10240) }),
  def({ key: "limits.exemptAdmins", group: "limits", label: "Admins sem limite", description: "Os workspaces de admins ignoram as cotas acima.", type: "boolean", default: true, env: "LIMIT_EXEMPT_ADMINS" }),

  def({ key: "mock.latencyMinMs", scope: "workspace", group: "mock", label: "Latência mínima (ms)", description: "Atraso artificial mínimo em cada resposta das APIs mockadas.", type: "number", default: 0, env: "MOCK_LATENCY_MIN_MS", schema: z.number().int().min(0).max(60000) }),
  def({ key: "mock.latencyMaxMs", scope: "workspace", group: "mock", label: "Latência máxima (ms)", description: "Sorteia entre a mínima e esta. Igual à mínima: atraso fixo.", type: "number", default: 0, env: "MOCK_LATENCY_MAX_MS", schema: z.number().int().min(0).max(60000) }),
  def({ key: "mock.errorRate", scope: "workspace", group: "mock", label: "Taxa de erro (%)", description: "Percentual de respostas que viram erro 500/502/503 sorteado. Header X-Mock-Status força um status.", type: "number", default: 0, env: "MOCK_ERROR_RATE", schema: z.number().min(0).max(100) }),
  def({ key: "mock.rateLimitPerMinute", group: "mock", label: "Limite de requisições por minuto", description: "Por credencial (ou IP, sem credencial) em cada workspace. 0 desliga.", type: "number", default: 600, env: "MOCK_RATE_LIMIT", schema: z.number().int().min(0) }),
  def({ key: "mock.defaultPageSize", scope: "workspace", group: "mock", label: "Itens por página (padrão)", description: "Usado quando a requisição não manda limit.", type: "number", default: 20, env: "MOCK_PAGE_SIZE", schema: z.number().int().min(1).max(1000) }),
  def({ key: "mock.maxPageSize", scope: "workspace", group: "mock", label: "Itens por página (máximo)", description: "Teto para o parâmetro limit.", type: "number", default: 100, env: "MOCK_MAX_PAGE_SIZE", schema: z.number().int().min(1).max(5000) }),
  def({ key: "mock.confirmDeletes", scope: "workspace", group: "mock", label: "Exigir plano para excluir", description: "Ligado, DELETE direto responde 428 com o plano; executa só com X-Confirm-Plan ou POST /plans/{id}/confirm.", type: "boolean", default: false, env: "MOCK_CONFIRM_DELETES" }),
  def({ key: "mock.planTtlMinutes", scope: "workspace", group: "mock", label: "Validade de um plano (min)", description: "Depois disso a confirmação responde 410.", type: "number", default: 15, env: "MOCK_PLAN_TTL_MINUTES", schema: z.number().int().min(1).max(1440) }),

  def({ key: "data.locale", scope: "workspace", group: "data", label: "Idioma dos dados", description: "Locale do gerador para módulos de IA e registros novos.", type: "select", default: "pt_BR", env: "DATA_LOCALE", options: [{ value: "pt_BR", label: "Português (Brasil)" }, { value: "en", label: "Inglês" }, { value: "es", label: "Espanhol" }] }),
  def({ key: "data.seed", scope: "workspace", group: "data", label: "Semente", description: "Mesma semente, mesmos dados ao resetar um módulo.", type: "number", default: 42, env: "DATA_SEED", schema: z.number().int() }),
  def({ key: "data.scale", scope: "workspace", group: "data", label: "Escala de volume", description: "Multiplica a quantidade de registros dos módulos prontos (1 = padrão). Vale no próximo reset. Limitada pelo teto da instância.", type: "number", default: 1, env: "DATA_SCALE", schema: z.number().min(0.2).max(10) }),

  def({ key: "ai.provider", scope: "user", group: "ai", label: "Provedor", description: "Anthropic (Claude) ou qualquer API compatível com OpenAI (OpenAI, OpenRouter, Groq, Ollama...).", type: "select", default: "anthropic", env: "AI_PROVIDER", options: [{ value: "anthropic", label: "Anthropic (Claude)" }, { value: "openai", label: "OpenAI-compatível" }] }),
  def({ key: "ai.anthropicApiKey", scope: "user", group: "ai", label: "Anthropic API key", description: "Chave da Anthropic (fica cifrada no banco).", type: "secret", default: "", env: "ANTHROPIC_API_KEY" }),
  def({ key: "ai.anthropicModel", scope: "user", group: "ai", label: "Modelo Anthropic", description: "ID do modelo Claude.", type: "string", default: "claude-opus-5-5", env: "ANTHROPIC_MODEL" }),
  def({ key: "ai.anthropicEffort", scope: "user", group: "ai", label: "Esforço (Anthropic)", description: "Profundidade do raciocínio: mais alto, mais lento e caro.", type: "select", default: "medium", env: "ANTHROPIC_EFFORT", options: [{ value: "low", label: "Baixo" }, { value: "medium", label: "Médio" }, { value: "high", label: "Alto" }] }),
  def({ key: "ai.anthropicFallbacks", group: "ai", label: "Fallback em recusa (Anthropic)", description: "Se o modelo recusar o pedido, a própria API tenta outro modelo (fallbacks: default).", type: "boolean", default: true, env: "ANTHROPIC_FALLBACKS" }),
  def({ key: "ai.openaiApiKey", scope: "user", group: "ai", label: "API key OpenAI-compatível", description: "Chave do provedor compatível (vazio para Ollama local).", type: "secret", default: "", env: "OPENAI_API_KEY" }),
  def({ key: "ai.openaiBaseUrl", scope: "user", group: "ai", label: "Base URL OpenAI-compatível", description: "Ex.: https://api.openai.com/v1, https://openrouter.ai/api/v1, http://ollama:11434/v1.", type: "string", default: "https://api.openai.com/v1", env: "OPENAI_BASE_URL" }),
  def({ key: "ai.openaiModel", scope: "user", group: "ai", label: "Modelo OpenAI-compatível", description: "Nome do modelo no provedor escolhido.", type: "string", default: "", env: "OPENAI_MODEL", placeholder: "ex.: gpt-4.1-mini, llama3.1" }),
  def({ key: "ai.openaiJsonSchema", scope: "user", group: "ai", label: "Saída estruturada (json_schema)", description: "Desligue se o provedor não suportar response_format json_schema; aí usa json_object.", type: "boolean", default: true, env: "OPENAI_JSON_SCHEMA" }),
  def({ key: "ai.temperature", group: "ai", label: "Temperatura (OpenAI-compatível)", description: "Criatividade das respostas. Modelos Claude atuais não usam este parâmetro.", type: "number", default: 0.7, env: "AI_TEMPERATURE", schema: z.number().min(0).max(2) }),
  def({ key: "ai.maxTokens", group: "ai", label: "Máximo de tokens", description: "Teto de saída por geração.", type: "number", default: 16000, env: "AI_MAX_TOKENS", schema: z.number().int().min(1000).max(64000) }),
  def({ key: "ai.defaultRecords", group: "ai", label: "Registros por recurso (padrão)", description: "Quantos registros gerar para cada recurso de um módulo novo.", type: "number", default: 30, env: "AI_DEFAULT_RECORDS", schema: z.number().int().min(1).max(5000) }),
  def({ key: "ai.maxRecords", group: "ai", label: "Registros por recurso (máximo)", description: "Teto aceito na geração.", type: "number", default: 1000, env: "AI_MAX_RECORDS", schema: z.number().int().min(1).max(20000) }),

  def({ key: "ai.shareInstanceKey", group: "ai", label: "Compartilhar a chave da instância", description: "Ligado, quem não cadastrou a própria chave usa a configurada aqui (o custo é seu). Desligado, só admins usam; cada usuário traz a sua em Minha conta.", type: "boolean", default: false, env: "AI_SHARE_INSTANCE_KEY" }),
  def({ key: "ai.userBaseUrls", group: "ai", label: "Base URLs permitidas para usuários", description: "Endereços OpenAI-compatíveis que usuários comuns podem escolher, separados por vírgula (evita que apontem para a rede interna). Admins usam qualquer um.", type: "string", default: "https://api.openai.com/v1,https://openrouter.ai/api/v1,https://api.groq.com/openai/v1", env: "AI_USER_BASE_URLS" }),

  def({ key: "compat.legacyRoutes", group: "compat", label: "Rotas antigas /api/v1/<módulo>", description: "Mantém as URLs sem workspace funcionando, apontando para o workspace do admin mais antigo (com header Deprecation).", type: "boolean", default: true, env: "LEGACY_ROUTES" }),

  def({ key: "rh.salarioMinimo", scope: "workspace", group: "rh", label: "Salário mínimo", description: "Base para pisos e geração de salários.", type: "number", default: 1518, env: "RH_SALARIO_MINIMO", schema: z.number().positive() }),
  def({ key: "rh.inssFaixas", scope: "workspace", group: "rh", label: "Faixas do INSS", description: "Tabela progressiva: [{ ate, aliquota }] com ate=null na última faixa (teto).", type: "json", default: [{ ate: 1518, aliquota: 7.5 }, { ate: 2793.88, aliquota: 9 }, { ate: 4190.83, aliquota: 12 }, { ate: 8157.41, aliquota: 14 }], schema: z.array(faixa).min(1) }),
  def({ key: "rh.irrfFaixas", scope: "workspace", group: "rh", label: "Faixas do IRRF", description: "[{ ate, aliquota, deducao }] com ate=null na última faixa.", type: "json", default: [{ ate: 2428.8, aliquota: 0, deducao: 0 }, { ate: 2826.65, aliquota: 7.5, deducao: 182.16 }, { ate: 3751.05, aliquota: 15, deducao: 394.16 }, { ate: 4664.68, aliquota: 22.5, deducao: 675.49 }, { ate: null, aliquota: 27.5, deducao: 908.73 }], schema: z.array(faixa).min(1) }),
  def({ key: "rh.irrfDeducaoDependente", scope: "workspace", group: "rh", label: "Dedução por dependente (IRRF)", description: "Valor deduzido da base por dependente.", type: "number", default: 189.59, schema: z.number().min(0) }),
  def({ key: "rh.irrfDescontoSimplificado", scope: "workspace", group: "rh", label: "Desconto simplificado (IRRF)", description: "Usado no lugar das deduções legais quando for maior.", type: "number", default: 607.2, schema: z.number().min(0) }),
  def({ key: "rh.fgtsAliquota", scope: "workspace", group: "rh", label: "Alíquota do FGTS (%)", description: "Depósito mensal sobre a remuneração.", type: "number", default: 8, schema: z.number().min(0).max(100) }),
];

export const SETTINGS_BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

/** Converte o texto de uma env para o tipo da setting. */
export function parseEnvValue(def: SettingDef, raw: string): unknown {
  switch (def.type) {
    case "number":
      return Number(raw);
    case "boolean":
      return ["1", "true", "yes", "on", "sim"].includes(raw.toLowerCase());
    case "json":
      return JSON.parse(raw);
    default:
      return raw;
  }
}
