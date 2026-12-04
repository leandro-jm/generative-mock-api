import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Link2, Plus } from "lucide-react";
import { del, get, patch, post, put, type Invite, type Role, type User } from "../lib/api";
import { dateTime } from "../lib/format";
import { useSession } from "../lib/session";
import { Badge, Button, Card, CopyButton, ErrorBox, Field, Input, Loading, Modal, PageHeader, Select, Switch, useToast, type Tone } from "../components/ui";

const ROLES: { value: Role; label: string; help: string }[] = [
  { value: "user", label: "Usuário", help: "Dono do próprio workspace: cria módulos, dados e chaves só dele." },
  { value: "admin", label: "Admin", help: "Também administra a instância: usuários, convites e configurações. Não vê os dados dos outros." },
];
const SIGNUP = [
  { value: "closed", label: "Fechado", help: "Só o admin cria contas." },
  { value: "invite", label: "Por convite", help: "Só quem recebe um link de convite se cadastra." },
  { value: "open", label: "Aberto", help: "Qualquer pessoa cria conta em /cadastro." },
] as const;
const INVITE_STATUS: Record<Invite["status"], { label: string; tone: Tone }> = {
  pending: { label: "pendente", tone: "accent" },
  used: { label: "usado", tone: "green" },
  expired: { label: "expirado", tone: "slate" },
  revoked: { label: "revogado", tone: "rose" },
};

export function UsersPage() {
  const { user: me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ["users"], queryFn: () => get<{ data: User[] }>("/admin-api/users") });
  const [editing, setEditing] = useState<User | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);

  const update = async (u: User, body: Partial<User>) => {
    setError(null);
    try {
      await patch(`/admin-api/users/${u.id}`, body);
      await qc.invalidateQueries({ queryKey: ["users"] });
    } catch (e) {
      setError(e);
    }
  };
  const remove = async (u: User) => {
    if (!confirm(`Excluir ${u.name}? O workspace @${u.handle}, com todos os módulos, dados e API keys, também será apagado.`)) return;
    setError(null);
    try {
      await del(`/admin-api/users/${u.id}`);
      await qc.invalidateQueries({ queryKey: ["users"] });
      toast("Usuário excluído.");
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Usuários" description="Cada conta tem um workspace isolado. Como admin, você gerencia as contas, mas não vê os módulos nem os dados delas." actions={<Button onClick={() => setEditing("new")}><Plus className="size-4" /> Novo usuário</Button>} />
      <SignupCard />
      <ErrorBox error={error} />
      {isLoading ? <Loading /> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left text-xs text-fg-3 uppercase"><tr><th className="px-4 py-2">Nome</th><th className="px-4 py-2">E-mail</th><th className="px-4 py-2">Workspace</th><th className="px-4 py-2">Papel</th><th className="px-4 py-2">Ativo</th><th className="px-4 py-2">Último acesso</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {data?.data.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2 font-medium">{u.name} {u.id === me.id && <Badge>você</Badge>}</td>
                  <td className="px-4 py-2">{u.email}</td>
                  <td className="px-4 py-2 font-mono text-xs">{u.handle ? `@${u.handle}` : "—"}</td>
                  <td className="px-4 py-2">
                    <Select value={u.role} disabled={u.id === me.id} onChange={(e) => update(u, { role: e.target.value as Role })} className="h-8 w-32 py-0">
                      {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </Select>
                  </td>
                  <td className="px-4 py-2"><Switch checked={u.active} disabled={u.id === me.id} onChange={(v) => update(u, { active: v })} /></td>
                  <td className="px-4 py-2 text-fg-3">{u.last_login_at ? dateTime(u.last_login_at) : "nunca"}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>Editar</Button>
                    {u.id !== me.id && <Button size="sm" variant="ghost" onClick={() => remove(u)}>Excluir</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <InvitesCard />
      {editing && <UserModal user={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await qc.invalidateQueries({ queryKey: ["users"] }); toast("Usuário salvo."); }} />}
    </div>
  );
}

function SignupCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ["invites"], queryFn: () => get<{ data: Invite[]; signup: "closed" | "invite" | "open" }>("/admin-api/invites") });
  const [saving, setSaving] = useState(false);
  if (!data) return null;
  const change = async (value: string) => {
    setSaving(true);
    try {
      await put("/admin-api/settings", { values: { "auth.signup": value } });
      await qc.invalidateQueries({ queryKey: ["invites"] });
      toast(`Cadastro: ${SIGNUP.find((s) => s.value === value)?.label.toLowerCase()}.`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
      <div>
        <h2 className="font-semibold">Cadastro de contas</h2>
        <p className="text-sm text-fg-2">{SIGNUP.find((s) => s.value === data.signup)?.help}{data.signup === "open" && <> Link: <code className="font-mono text-xs">{location.origin}/cadastro</code></>}</p>
      </div>
      <Select value={data.signup} disabled={saving} onChange={(e) => change(e.target.value)} className="w-44">
        {SIGNUP.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </Select>
    </Card>
  );
}

function InvitesCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ["invites"], queryFn: () => get<{ data: Invite[]; signup: "closed" | "invite" | "open" }>("/admin-api/invites") });
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const revoke = async (i: Invite) => {
    await post(`/admin-api/invites/${i.id}/revoke`);
    await qc.invalidateQueries({ queryKey: ["invites"] });
    toast("Convite revogado.");
  };
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Convites</h2>
          <p className="text-sm text-fg-2">Link de uso único, com validade. Funciona com o cadastro por convite ou aberto.</p>
        </div>
        <Button variant="secondary" onClick={() => setOpen(true)}><Link2 className="size-4" /> Novo convite</Button>
      </div>
      {data?.signup === "closed" && <p className="mb-3 rounded-lg border border-warning-border bg-warning-dim p-2 text-xs text-warning">Com o cadastro fechado, os links de convite não funcionam. Mude para “Por convite” acima.</p>}
      {data && data.data.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-fg-3 uppercase"><tr><th className="py-2 pr-4">Para</th><th className="py-2 pr-4">Papel</th><th className="py-2 pr-4">Status</th><th className="py-2 pr-4">Expira</th><th className="py-2 pr-4">Usado por</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {data.data.map((i) => (
                <tr key={i.id}>
                  <td className="py-2 pr-4">{i.email ?? <span className="text-fg-3">qualquer e-mail</span>}{i.note && <span className="block text-xs text-fg-3">{i.note}</span>}</td>
                  <td className="py-2 pr-4">{i.role === "admin" ? "Admin" : "Usuário"}</td>
                  <td className="py-2 pr-4"><Badge tone={INVITE_STATUS[i.status].tone}>{INVITE_STATUS[i.status].label}</Badge></td>
                  <td className="py-2 pr-4 text-fg-3">{dateTime(i.expires_at)}</td>
                  <td className="py-2 pr-4 text-fg-3">{i.used_by_email ?? "—"}</td>
                  <td className="py-2 text-right">{i.status === "pending" && <Button size="sm" variant="ghost" onClick={() => revoke(i)}><Ban className="size-3.5" /> Revogar</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-fg-3">Nenhum convite ainda.</p>
      )}
      {open && <InviteModal onClose={() => setOpen(false)} onCreated={async (url) => { setOpen(false); setCreated(url); await qc.invalidateQueries({ queryKey: ["invites"] }); }} />}
      <Modal open={created !== null} onClose={() => setCreated(null)} title="Convite criado" footer={<Button onClick={() => setCreated(null)}>Já copiei</Button>}>
        <div className="space-y-3">
          <p className="text-sm">Envie este link para a pessoa. Ele aparece só agora e vale para um cadastro.</p>
          <div className="flex items-center gap-2"><code className="flex-1 rounded bg-surface-2 p-2 font-mono text-xs break-all">{created}</code><CopyButton text={created ?? ""} /></div>
        </div>
      </Modal>
    </Card>
  );
}

function InviteModal({ onClose, onCreated }: { onClose: () => void; onCreated: (url: string) => void }) {
  const [form, setForm] = useState({ email: "", role: "user" as Role, note: "" });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await post<{ url: string }>("/admin-api/invites", { email: form.email || null, role: form.role, note: form.note || null });
      onCreated(res.url);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Novo convite" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={saving} onClick={save}>Gerar link</Button></>}>
      <div className="space-y-4">
        <ErrorBox error={error} />
        <Field label="E-mail" help="Opcional. Preenchido, só este e-mail usa o convite."><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Papel" help={ROLES.find((r) => r.value === form.role)?.help}>
          <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
        </Field>
        <Field label="Observação" help="Só para você lembrar para quem é."><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} /></Field>
      </div>
    </Modal>
  );
}

function UserModal({ user, onClose, onSaved }: { user: User | null; onClose: () => void; onSaved: () => void }) {
  const { minPasswordLength } = useSession();
  const [form, setForm] = useState({ name: user?.name ?? "", email: user?.email ?? "", handle: user?.handle ?? "", password: "", role: user?.role ?? ("user" as Role) });
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (user) await patch(`/admin-api/users/${user.id}`, { name: form.name, ...(form.handle && form.handle !== user.handle ? { handle: form.handle } : {}), ...(form.password ? { password: form.password } : {}) });
      else await post("/admin-api/users", { name: form.name, email: form.email, password: form.password, role: form.role, ...(form.handle ? { handle: form.handle } : {}) });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={user ? `Editar ${user.name}` : "Novo usuário"} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={saving} onClick={save}>Salvar</Button></>}>
      <div className="space-y-4">
        <ErrorBox error={error} />
        <Field label="Nome" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        {!user && <Field label="E-mail" required><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>}
        <Field label="Handle do workspace" help={user ? "Trocar muda as URLs das APIs dessa pessoa; as antigas deixam de funcionar." : "Vazio: sugere pelo e-mail."}>
          <Input value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value.toLowerCase() })} className="font-mono" maxLength={32} />
        </Field>
        <Field label={user ? "Nova senha" : "Senha"} required={!user} help={user ? "Vazio mantém a atual. Trocar encerra as sessões da pessoa." : `Mínimo de ${minPasswordLength} caracteres.`}><Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" /></Field>
        {!user && (
          <Field label="Papel" help={ROLES.find((r) => r.value === form.role)?.help}>
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
          </Field>
        )}
      </div>
    </Modal>
  );
}
