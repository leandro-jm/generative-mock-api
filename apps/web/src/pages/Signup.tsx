// Cadastro: /cadastro (quando aberto) e /convite/:token (link de convite de uso único).
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { get, post } from "../lib/api";
import { Button, ErrorBox, Field, Input, Loading, Logo, ThemeSelector } from "../components/ui";

const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const suggest = (email: string) =>
  (email.split("@")[0] ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);

export function SignupPage({ appName, minPasswordLength }: { appName: string; minPasswordLength: number }) {
  const { token } = useParams();
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => get<{ valid: boolean; email: string | null }>(`/admin-api/invites/${encodeURIComponent(token!)}/check`),
    enabled: Boolean(token),
  });
  const [form, setForm] = useState({ name: "", email: "", handle: "", password: "", confirm: "" });
  const [handleTouched, setHandleTouched] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Convite preso a um e-mail: já preenche.
  useEffect(() => {
    if (invite.data?.email) setForm((f) => ({ ...f, email: invite.data!.email! }));
  }, [invite.data]);
  const handle = handleTouched ? form.handle : suggest(form.email);
  const handleOk = !handle || HANDLE_RE.test(handle);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirm) return setError(new Error("As senhas não conferem."));
    setSaving(true);
    setError(null);
    try {
      await post("/admin-api/signup", { name: form.name, email: form.email, password: form.password, ...(handle ? { handle } : {}), ...(token ? { inviteToken: token } : {}) });
      location.href = "/";
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  if (token && invite.isLoading) return <Loading />;
  const invalidInvite = token && !invite.data?.valid;

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-bg p-4">
      <div className="landing-grid pointer-events-none absolute inset-0" aria-hidden />
      <div className="absolute top-3 right-3">
        <ThemeSelector />
      </div>
      <div className="anim-fade-up relative w-full max-w-md rounded-[10px] border border-line bg-surface shadow-[var(--shadow-pop)]">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <span className="flex min-w-0 items-center gap-2 font-semibold tracking-tight">
            <Logo className="size-6 shrink-0 text-fg" />
            <span className="truncate">{appName}</span>
          </span>
          <span className="text-sm font-medium text-fg-2">{token ? "Convite" : "Criar conta"}</span>
        </div>
        {invalidInvite ? (
          <div className="space-y-4 p-5">
            <p className="text-sm text-fg-2">Este convite não vale mais: pode ter expirado, sido usado ou revogado. Peça um novo a quem convidou você.</p>
            <Link to="/login"><Button variant="secondary" className="w-full">Ir para o login</Button></Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4 p-5">
            <p className="text-sm text-fg-2">Você ganha um workspace só seu: os módulos, dados e chaves que criar lá ficam isolados de outras contas.</p>
            <ErrorBox error={error} />
            <Field label="Seu nome" required><Input value={form.name} onChange={set("name")} required autoFocus maxLength={100} /></Field>
            <Field label="E-mail" required help={invite.data?.email ? "O convite é para este e-mail." : undefined}>
              <Input type="email" value={form.email} onChange={set("email")} required readOnly={Boolean(invite.data?.email)} autoComplete="username" />
            </Field>
            <Field
              label="Handle do workspace"
              error={handleOk ? undefined : "Use de 3 a 32 caracteres: minúsculas, números e hífen."}
              help={<>Suas APIs ficam em <code className="font-mono">/api/v1/w/{handle || "<handle>"}</code>. Não dá para trocar depois.</>}
            >
              <Input value={handle} onChange={(e) => { setHandleTouched(true); setForm((f) => ({ ...f, handle: e.target.value.toLowerCase() })); }} className="font-mono" maxLength={32} placeholder="meu-time" />
            </Field>
            <Field label="Senha" required help={`Mínimo de ${minPasswordLength} caracteres. Evite senhas óbvias ou com o seu e-mail.`}>
              <Input type="password" value={form.password} onChange={set("password")} minLength={minPasswordLength} maxLength={256} required autoComplete="new-password" />
            </Field>
            <Field label="Confirme a senha" required><Input type="password" value={form.confirm} onChange={set("confirm")} required autoComplete="new-password" /></Field>
            <Button type="submit" loading={saving} disabled={!handleOk} className="w-full">Criar conta</Button>
            <p className="text-center text-xs text-fg-3">
              Já tem conta? <Link to="/login" className="text-fg-2 underline decoration-line-strong underline-offset-2 hover:text-fg">Entrar</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
