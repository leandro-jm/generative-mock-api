import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { BookOpen, Boxes, Database, Globe, KeyRound, Sparkles, Users } from "lucide-react";
import { get, type ModuleSummary } from "../lib/api";
import { number } from "../lib/format";
import { Card, Code, Loading, PageHeader } from "../components/ui";
import { useSession } from "../lib/session";
import { ViewBadges } from "./Modules";

interface Stats { modules: number; enabledModules: number; resources: number; records: number; users?: number; apiKeys: number; ai: { provider: string; configured: boolean; model: string }; publicAccess: "off" | "read" | "write"; workspace: string }

const PUBLIC_LABEL = { off: "Só com chave", read: "Leitura pública", write: "Tudo público" };

export function DashboardPage() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: () => get<Stats>("/admin-api/stats") });
  const modules = useQuery({ queryKey: ["modules"], queryFn: () => get<{ data: ModuleSummary[] }>("/admin-api/modules") });
  const { workspace } = useSession();
  const base = `${location.origin}${workspace.apiBase}`;
  if (stats.isLoading) return <Loading />;
  const s = stats.data!;
  const tiles = [
    { label: "Módulos ativos", value: `${s.enabledModules}/${s.modules}`, icon: Boxes, to: "/modulos" },
    { label: "Registros", value: number(s.records), icon: Database, to: "/modulos" },
    { label: "API keys ativas", value: number(s.apiKeys), icon: KeyRound, to: "/api-keys" },
    s.users !== undefined ? { label: "Usuários", value: number(s.users), icon: Users, to: "/usuarios" } : { label: "Acesso às APIs", value: PUBLIC_LABEL[s.publicAccess], icon: Globe, to: "/conta" },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Painel" description={<>Seu workspace <b className="font-mono">@{workspace.handle}</b>: APIs com dados fictícios seguindo OpenAPI 3.1, só suas, prontas para testes, demos e protótipos.</>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to}>
            <Card className="p-4 transition-colors hover:border-line-strong">
              <t.icon className="size-4 text-fg-3" />
              <p className="mt-2 text-2xl font-semibold tabular-nums">{t.value}</p>
              <p className="text-sm text-fg-2">{t.label}</p>
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <h2 className="font-semibold">Módulos</h2>
          {modules.data?.data.length === 0 && <p className="mt-2 text-sm text-fg-2">Nenhum módulo ainda. <Link to="/modulos" className="font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">Instale um demo</Link> ou <Link to="/ia" className="font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">gere um com IA</Link>.</p>}
          <ul className="mt-3 divide-y divide-line">
            {modules.data?.data.map((m) => (
              <li key={m.slug} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <Link to={`/modulos/${m.slug}`} className="font-medium hover:underline decoration-line-strong underline-offset-2">{m.title}</Link>
                  <p className="text-xs text-fg-3">{workspace.apiBase}/{m.slug} · {m.resources.length} recursos · {number(m.resources.reduce((a, r) => a + r.count, 0))} registros</p>
                </div>
                <ViewBadges views={m.views} />
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="size-4 text-fg-2" /> IA generativa</h2>
            <p className="mt-1 text-sm text-fg-2">{s.ai.configured ? `Configurada: ${s.ai.provider} · ${s.ai.model}` : "Cadastre a sua chave de IA para gerar módulos por prompt."}</p>
            <Link to={s.ai.configured ? "/ia" : "/conta"} className="mt-3 inline-block text-sm font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">{s.ai.configured ? "Gerar um módulo por prompt →" : "Configurar provedor →"}</Link>
          </Card>
          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-semibold"><BookOpen className="size-4 text-fg-2" /> Documentação</h2>
            <p className="mt-1 text-sm text-fg-2">Swagger UI com todos os endpoints e a spec JSON/YAML.</p>
            <div className="mt-3 flex gap-3 text-sm font-medium">
              <a href={workspace.docs} target="_blank" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">Swagger</a>
              <a href={`/w/${workspace.handle}/openapi.json`} target="_blank" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">openapi.json</a>
            </div>
          </Card>
        </div>
      </div>

      <Card className="space-y-3 p-5">
        <h2 className="font-semibold">Primeiros passos</h2>
        <p className="text-sm text-fg-2">
          Crie uma chave em <Link to="/api-keys" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">API Keys</Link> e envie no header <code>X-API-Key</code>, ou troque por um JWT. A chave só vale no seu workspace.
          {s.publicAccess !== "off" && <> Hoje o workspace também responde sem chave ({PUBLIC_LABEL[s.publicAccess].toLowerCase()}); mude em <Link to="/conta" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">Minha conta</Link>.</>}
        </p>
        <Code>{`# Lista filmes (página 1, 5 itens, mais recentes primeiro)
curl -H "X-API-Key: mk_SUA_CHAVE" "${base}/filmes/filmes?limit=5&sort=-ano"

# JWT a partir da chave
curl -X POST ${location.origin}/api/v1/auth/token -H "content-type: application/json" -d '{"apiKey":"mk_SUA_CHAVE"}'

# Views prontas para o front
curl -H "X-API-Key: mk_SUA_CHAVE" ${base}/livros/livros/_views/card?limit=6
curl -H "X-API-Key: mk_SUA_CHAVE" ${base}/rh/postos-trabalho/_views/map
curl -H "X-API-Key: mk_SUA_CHAVE" ${base}/rh/_views/diagrams/organograma

# Plano com confirmação (nada muda até o confirm)
curl -X POST -H "X-API-Key: mk_SUA_CHAVE" -H "content-type: application/json" \\
  ${base}/rh/plans -d '{"action":"desligar-colaborador","resource":"colaboradores","ids":[10]}'`}</Code>
      </Card>
    </div>
  );
}
