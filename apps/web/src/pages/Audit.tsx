// Auditoria (só admin): eventos de segurança da instância, com filtro por tipo, busca e "carregar mais".
import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { get, type AuditEntry } from "../lib/api";
import { dateTime } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Select, type Tone } from "../components/ui";

const EVENTS: Record<string, { label: string; tone?: Tone }> = {
  setup: { label: "Instância configurada", tone: "sky" },
  signup: { label: "Cadastro", tone: "green" },
  "signup.invite": { label: "Cadastro por convite", tone: "green" },
  login: { label: "Login" },
  "login.fail": { label: "Login falhou", tone: "amber" },
  "login.locked": { label: "Login bloqueado", tone: "rose" },
  "password.change": { label: "Senha trocada" },
  "account.delete": { label: "Conta excluída pelo dono", tone: "rose" },
  "user.create": { label: "Usuário criado", tone: "green" },
  "user.update": { label: "Usuário alterado" },
  "user.password_reset": { label: "Senha redefinida pelo admin", tone: "amber" },
  "user.delete": { label: "Usuário excluído", tone: "rose" },
  "invite.create": { label: "Convite criado", tone: "sky" },
  "invite.revoke": { label: "Convite revogado" },
  "apikey.create": { label: "API key criada", tone: "sky" },
  "apikey.revoke": { label: "API key revogada" },
  "apikey.delete": { label: "API key excluída" },
  "settings.update": { label: "Configuração alterada", tone: "amber" },
  "settings.reset": { label: "Configuração restaurada" },
  "settings.export_secrets": { label: "Segredos exportados", tone: "rose" },
  "module.install": { label: "Demo instalada" },
  "module.delete": { label: "Módulo removido" },
};

const CATEGORIES = [
  { value: "", label: "Todos os eventos" },
  { value: "login", label: "Logins" },
  { value: "signup", label: "Cadastros" },
  { value: "user", label: "Gestão de usuários" },
  { value: "account", label: "Contas excluídas pelo dono" },
  { value: "password", label: "Troca de senha" },
  { value: "invite", label: "Convites" },
  { value: "apikey", label: "API keys" },
  { value: "settings", label: "Configurações" },
  { value: "module", label: "Módulos" },
];

const PAGE = 100;

export function AuditPage() {
  const [action, setAction] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // Busca só depois de uma pausa na digitação.
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const list = useInfiniteQuery({
    queryKey: ["audit", action, q],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (pageParam) params.set("before", String(pageParam));
      if (action) params.set("action", action);
      if (q) params.set("q", q);
      return get<{ data: AuditEntry[]; next: number | null }>(`/admin-api/audit?${params}`);
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Auditoria"
        description="Eventos de segurança da instância: cadastros, logins (inclusive os que falharam), convites, API keys, usuários e configurações. Ficam guardados por 90 dias. Não registra o uso das APIs mockadas nem o conteúdo dos workspaces."
        actions={<Button variant="secondary" loading={list.isRefetching && !list.isFetchingNextPage} onClick={() => list.refetch()}>Atualizar</Button>}
      />
      <div className="flex flex-wrap gap-2">
        <Select value={action} onChange={(e) => setAction(e.target.value)} className="w-56" aria-label="Tipo de evento">
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar por e-mail, IP, handle…" className="max-w-xs" aria-label="Buscar" />
      </div>
      <ErrorBox error={list.error} />
      {list.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty title="Nenhum evento encontrado">{action || q ? "Tente outro filtro." : "Os eventos aparecem aqui conforme acontecem."}</Empty>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left text-xs text-fg-3 uppercase">
              <tr><th className="px-4 py-2">Quando</th><th className="px-4 py-2">Evento</th><th className="px-4 py-2">Quem</th><th className="px-4 py-2">Alvo</th><th className="px-4 py-2">IP</th><th className="px-4 py-2">Detalhes</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((e) => {
                const ev = EVENTS[e.action];
                return (
                  <tr key={e.id} className="align-top">
                    <td className="px-4 py-2 whitespace-nowrap text-fg-3" title={e.at}>{dateTime(e.at)}</td>
                    <td className="px-4 py-2"><Badge tone={ev?.tone}>{ev?.label ?? e.action}</Badge></td>
                    <td className="px-4 py-2">{actorOf(e)}</td>
                    <td className="px-4 py-2 font-mono text-xs break-all">{targetOf(e)}</td>
                    <td className="px-4 py-2 font-mono text-xs whitespace-nowrap text-fg-3">{e.ip ?? "—"}</td>
                    <td className="px-4 py-2 text-xs text-fg-2">{details(e)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {list.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Carregar mais</Button>
        </div>
      )}
    </div>
  );
}

/** Quem fez. Sem conta (login que falhou) mostra o e-mail tentado; conta já excluída aparece como tal. */
function actorOf(e: AuditEntry) {
  if (e.actor_email) return e.actor_email;
  const email = typeof e.meta?.email === "string" ? e.meta.email : null;
  if (e.actor_user_id) return <span className="text-fg-3">{email ?? "conta excluída"}{email && " (excluída)"}</span>;
  if (email) return <span className="text-fg-3">{email} (tentativa)</span>;
  return <span className="text-fg-3">—</span>;
}

function targetOf(e: AuditEntry) {
  if (e.target_email) return e.target_email;
  if (!e.target) return "—";
  // Usuário que não existe mais: o handle (se houver) diz mais que o id.
  if (e.action === "user.delete" || e.action === "account.delete") {
    const parts = [e.meta?.email, typeof e.meta?.handle === "string" ? `@${e.meta.handle}` : null].filter((x): x is string => typeof x === "string");
    return parts.length ? parts.join(" · ") : "conta excluída";
  }
  return e.target;
}

/** Detalhes em "chave: valor", sem o que já aparece nas outras colunas. */
function details(e: AuditEntry) {
  if (!e.meta) return null;
  // E-mail e handle já aparecem em "quem" (login que falhou) ou em "alvo" (conta excluída).
  const skip = new Set(["email"]);
  if (e.action === "user.delete" || e.action === "account.delete") skip.add("handle");
  const parts = Object.entries(e.meta)
    .filter(([k, v]) => !skip.has(k) && v !== undefined && v !== null)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  return parts.length ? parts.join(" · ") : null;
}
