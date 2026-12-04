import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Download, Plus } from "lucide-react";
import { get, patch, post, type Builtin, type ModuleSummary, type ViewKey } from "../lib/api";
import { number, SOURCE_LABEL, VIEW_LABEL } from "../lib/format";
import { useSession } from "../lib/session";
import { Badge, Button, Card, ErrorBox, Loading, PageHeader, Switch, useToast } from "../components/ui";

export function ViewBadges({ views }: { views: Record<ViewKey, boolean> }) {
  return (
    <div className="flex flex-wrap gap-1">
      {(Object.keys(VIEW_LABEL) as ViewKey[]).map((v) => (
        <Badge key={v} tone={views[v] ? "green" : "slate"} className={views[v] ? "" : "line-through opacity-60"}>{VIEW_LABEL[v]}</Badge>
      ))}
    </div>
  );
}

export function ModulesPage() {
  const { workspace } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error, isLoading } = useQuery({ queryKey: ["modules"], queryFn: () => get<{ data: ModuleSummary[] }>("/admin-api/modules") });

  const toggle = async (m: ModuleSummary, enabled: boolean) => {
    await patch(`/admin-api/modules/${m.slug}`, { enabled });
    await qc.invalidateQueries({ queryKey: ["modules"] });
    toast(`${m.title} ${enabled ? "ligado" : "desligado"}.`);
  };

  if (isLoading) return <Loading />;
  return (
    <div>
      <PageHeader
        title="Módulos"
        description="Cada módulo é uma API com vários recursos, só do seu workspace. Instale demos com dados coerentes ou crie os seus com IA ou à mão."
        actions={<Link to="/ia"><Button><Plus className="size-4" /> Novo módulo</Button></Link>}
      />
      <ErrorBox error={error} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data?.data.map((m) => (
          <Card key={m.slug} className="flex flex-col p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link to={`/modulos/${m.slug}`} className="font-semibold hover:underline decoration-line-strong underline-offset-2">{m.title}</Link>
                <p className="font-mono text-xs text-fg-3">{workspace.apiBase}/{m.slug}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={m.source === "builtin" ? "accent" : m.source === "ai" ? "amber" : "slate"}>{SOURCE_LABEL[m.source]}</Badge>
                <Switch checked={m.enabled} onChange={(v) => toggle(m, v)} label="Ligado" />
              </div>
            </div>
            <p className="mt-2 line-clamp-3 text-sm text-fg-2">{m.description}</p>
            <div className="mt-3"><ViewBadges views={m.views} /></div>
            <p className="mt-3 text-xs text-fg-3">{m.resources.length} recursos · {number(m.resources.reduce((a, r) => a + r.count, 0))} registros</p>
            <div className="mt-auto flex gap-2 pt-4">
              <Link to={`/modulos/${m.slug}`}><Button variant="secondary" size="sm">Abrir</Button></Link>
              <Link to={`/views?module=${m.slug}`}><Button variant="secondary" size="sm">Views</Button></Link>
              <a href={`${workspace.docs}?module=${m.slug}`} target="_blank"><Button variant="ghost" size="sm">Docs</Button></a>
            </div>
          </Card>
        ))}
      </div>
      {data?.data.length === 0 && <p className="text-sm text-fg-2">Nenhum módulo ainda. Instale um demo abaixo ou gere um com IA.</p>}
      <DemosCard />
    </div>
  );
}

/** Demos prontos: cada workspace instala a própria cópia, com dados isolados. */
function DemosCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ["builtins"], queryFn: () => get<{ data: Builtin[] }>("/admin-api/builtins") });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const available = data?.data.filter((b) => !b.installed) ?? [];
  if (!available.length) return null;
  const install = async (b: Builtin) => {
    setBusy(b.slug);
    setError(null);
    try {
      await post("/admin-api/modules/install", { slug: b.slug });
      await Promise.all([qc.invalidateQueries({ queryKey: ["modules"] }), qc.invalidateQueries({ queryKey: ["builtins"] }), qc.invalidateQueries({ queryKey: ["stats"] })]);
      toast(`${b.title} instalado.`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="mt-8 space-y-3">
      <div>
        <h2 className="font-semibold">Demos disponíveis</h2>
        <p className="text-sm text-fg-2">Módulos prontos, com dados fictícios coerentes e as 7 views. A cópia é só sua: mexer nos dados não afeta ninguém.</p>
      </div>
      <ErrorBox error={error} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {available.map((b) => (
          <Card key={b.slug} className="flex flex-col p-5">
            <p className="font-semibold">{b.title}</p>
            <p className="mt-1 line-clamp-3 text-sm text-fg-2">{b.description}</p>
            <p className="mt-2 text-xs text-fg-3">{b.resources} recursos</p>
            <div className="mt-auto pt-4">
              <Button variant="secondary" size="sm" loading={busy === b.slug} disabled={busy !== null} onClick={() => install(b)}><Download className="size-3.5" /> Instalar</Button>
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}
