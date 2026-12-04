// Minha conta: perfil, senha, workspace (acesso, comportamento, dados), a chave de IA de cada um (BYOK) e a exclusão da conta.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, del, get, patch, post, put, type SettingGroup, type SettingView } from "../lib/api";
import { useSession } from "../lib/session";
import { Button, Card, CopyButton, ErrorBox, Field, Input, Loading, Modal, PageHeader, useToast } from "../components/ui";
import { SettingsGroups } from "../components/SettingsForm";

interface AccountSettings {
  groups: SettingGroup[];
  settings: SettingView[];
  /** Base URLs OpenAI-compatíveis permitidas (null: admin, qualquer uma). */
  aiBaseUrls: string[] | null;
}

export function AccountPage() {
  const { user, workspace, minPasswordLength } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ["account-settings"], queryFn: () => get<AccountSettings>("/admin-api/account/settings") });
  const [testing, setTesting] = useState(false);
  const url = `${location.origin}${workspace.apiBase}`;

  const testAi = async () => {
    setTesting(true);
    try {
      const r = await post<{ message: string }>("/admin-api/ai/test");
      toast(`Conexão ok: ${r.message}`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Minha conta" description="Seu perfil, o seu workspace e a sua chave de IA. Nada daqui afeta outras contas." />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3 p-5">
          <h2 className="font-semibold">Workspace</h2>
          <p className="text-sm text-fg-2">Todas as suas APIs mockadas ficam isoladas neste endereço. API keys e tokens criados por você só valem aqui.</p>
          <Field label="Handle"><Input value={`@${workspace.handle}`} readOnly className="font-mono" /></Field>
          <Field label="URL base das APIs">
            <div className="flex items-center gap-2"><Input value={url} readOnly className="flex-1 font-mono text-xs" /><CopyButton text={url} /></div>
          </Field>
          <p className="text-xs text-fg-3">
            Documentação: <a href={workspace.docs} target="_blank" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">{workspace.docs}</a>. O handle não muda pela tela; se precisar, peça ao admin.
          </p>
        </Card>
        <ProfileCard key={user.id} minPasswordLength={minPasswordLength} />
      </div>

      {settings.isLoading || !settings.data ? (
        <Loading />
      ) : (
        <SettingsGroups
          groups={settings.data.groups}
          settings={settings.data.settings}
          showEnv={false}
          resetLabel="usar o padrão"
          onSave={async (values) => {
            await put("/admin-api/account/settings", { values });
            await qc.invalidateQueries({ queryKey: ["account-settings"] });
            await qc.invalidateQueries({ queryKey: ["stats"] });
            await qc.invalidateQueries({ queryKey: ["ai-status"] });
          }}
          onReset={async (s) => {
            await del(`/admin-api/account/settings/${s.key}`);
            await qc.invalidateQueries({ queryKey: ["account-settings"] });
          }}
          hint={(s) =>
            s.key === "ai.openaiBaseUrl" && settings.data?.aiBaseUrls ? <span className="text-fg-3 italic">Permitidas: {settings.data.aiBaseUrls.join(", ")}.</span> : null
          }
          actions={(g) => (g === "ai" ? <Button variant="secondary" loading={testing} onClick={testAi}>Testar conexão</Button> : null)}
        />
      )}

      <DeleteAccountCard />
    </div>
  );
}

function DeleteAccountCard() {
  const { user, workspace } = useSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [deleting, setDeleting] = useState(false);
  const typed = confirm.trim().toLowerCase().replace(/^@/, "") === workspace.handle;

  const close = () => {
    setOpen(false);
    setPassword("");
    setConfirm("");
    setError(null);
  };
  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api("/admin-api/me", { method: "DELETE", body: { password, confirm } });
      qc.clear();
      location.replace("/login?conta=excluida");
    } catch (e) {
      setError(e);
      setDeleting(false);
    }
  };

  return (
    <Card className="border-danger-border p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-semibold text-danger">Excluir minha conta</h2>
          <p className="mt-1 text-sm text-fg-2">
            Apaga sua conta e o workspace <span className="font-mono">@{workspace.handle}</span> com todos os módulos, registros, planos, API keys e configurações. As URLs param de responder na hora e o handle fica reservado por 30 dias. Não dá para desfazer.
          </p>
          {user.role === "admin" && <p className="mt-1 text-xs text-fg-3">Você é admin: se for o único, promova outra pessoa a admin antes.</p>}
        </div>
        <Button variant="danger" onClick={() => setOpen(true)}>Excluir conta</Button>
      </div>
      <Modal
        open={open}
        onClose={close}
        title="Excluir minha conta"
        footer={<><Button variant="secondary" onClick={close}>Cancelar</Button><Button variant="danger" loading={deleting} disabled={!typed || !password} onClick={remove}>Excluir definitivamente</Button></>}
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (typed && password) remove(); }}>
          <p className="text-sm text-fg-2">Tudo do workspace <span className="font-mono">@{workspace.handle}</span> será apagado e quem usa suas APIs mockadas começa a receber 404. Para confirmar, digite o handle e sua senha.</p>
          <ErrorBox error={error} />
          <Field label={`Digite @${workspace.handle}`}><Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono" autoFocus /></Field>
          <Field label="Senha atual"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
          <button type="submit" hidden />
        </form>
      </Modal>
    </Card>
  );
}

function ProfileCard({ minPasswordLength }: { minPasswordLength: number }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (password && password !== confirm) return setError(new Error("As senhas não conferem."));
    setSaving(true);
    setError(null);
    try {
      await patch("/admin-api/me", { name, ...(password ? { currentPassword, password } : {}) });
      await qc.invalidateQueries({ queryKey: ["me"] });
      setCurrent("");
      setPassword("");
      setConfirm("");
      toast(password ? "Senha trocada. As outras sessões foram encerradas." : "Perfil atualizado.");
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Perfil</h2>
          <p className="text-sm text-fg-2">{user.email} · {user.role === "admin" ? "admin da instância" : "usuário"}</p>
        </div>
        <Button loading={saving} onClick={save}>Salvar</Button>
      </div>
      <ErrorBox error={error} />
      <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Senha atual" help="Só para trocar a senha."><Input type="password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nova senha" help={`Mínimo de ${minPasswordLength} caracteres.`}><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={minPasswordLength} autoComplete="new-password" /></Field>
        <Field label="Confirme"><Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Card>
  );
}
