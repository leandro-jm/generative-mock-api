// Formulário de configurações por grupo: usado em Configurações (instância) e em Minha conta (workspace e IA).
import { useEffect, useState, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import type { SettingGroup, SettingView } from "../lib/api";
import { Badge, Button, Card, ErrorBox, Field, Input, Select, Switch, Textarea, useToast, type Tone } from "./ui";

const SOURCE: Record<SettingView["source"], { label: string; tone: Tone }> = {
  ui: { label: "salvo", tone: "accent" },
  env: { label: "env", tone: "amber" },
  default: { label: "padrão", tone: "slate" },
  instance: { label: "padrão da instância", tone: "slate" },
};

export function SettingInput({ s, value, onChange }: { s: SettingView; value: unknown; onChange: (v: unknown) => void }) {
  switch (s.type) {
    case "boolean":
      return <div><Switch checked={Boolean(value)} onChange={onChange} label={s.label} /></div>;
    case "number":
      return <Input type="number" step="any" value={String(value ?? "")} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />;
    case "select":
      return <Select value={String(value)} onChange={(e) => onChange(e.target.value)}>{s.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>;
    case "secret":
      return <Input type="password" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder={s.isSet ? "•••••••• (definida; digite para trocar)" : "não definida"} autoComplete="off" />;
    case "json":
      return <Textarea className="font-mono text-xs" value={typeof value === "string" ? value : JSON.stringify(value, null, 2)} onChange={(e) => onChange(e.target.value)} rows={6} />;
    case "text":
      return <Textarea value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    default:
      return <Input value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder={s.placeholder} />;
  }
}

/**
 * Um card por grupo, com Salvar por grupo. onSave recebe só o que mudou (segredo vazio = mantém).
 * resetLabel: texto do link que apaga o valor salvo.
 */
export function SettingsGroups({
  groups,
  settings,
  onSave,
  onReset,
  actions,
  showEnv = true,
  resetLabel = "restaurar",
  hint,
}: {
  groups: SettingGroup[];
  settings: SettingView[];
  onSave: (values: Record<string, unknown>) => Promise<unknown>;
  onReset: (s: SettingView) => Promise<unknown>;
  actions?: (groupId: string) => ReactNode;
  showEnv?: boolean;
  resetLabel?: string;
  /** Texto extra abaixo da descrição de um campo. */
  hint?: (s: SettingView) => ReactNode;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<unknown>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    setDraft(Object.fromEntries(settings.map((s) => [s.key, s.type === "secret" ? "" : s.value])));
  }, [settings]);

  const saveGroup = async (group: string) => {
    setSaving(group);
    setErrors(null);
    try {
      const values: Record<string, unknown> = {};
      for (const s of settings.filter((x) => x.group === group)) {
        let v = draft[s.key];
        if (s.type === "secret" && v === "") continue; // segredo vazio: mantém
        if (s.type === "json" && typeof v === "string") v = JSON.parse(v);
        if (JSON.stringify(v) !== JSON.stringify(s.value) || s.type === "secret") values[s.key] = v;
      }
      if (!Object.keys(values).length) return toast("Nada mudou.");
      await onSave(values);
      toast("Configurações salvas. Já estão valendo.");
    } catch (e) {
      setErrors(e instanceof SyntaxError ? new Error(`JSON inválido: ${e.message}`) : e);
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-6">
      <ErrorBox error={errors} />
      {groups.map((g) => {
        const items = settings.filter((s) => s.group === g.id);
        if (!items.length) return null;
        return (
          <Card key={g.id} className="p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">{g.label}</h2>
                <p className="text-sm text-fg-2">{g.description}</p>
              </div>
              <div className="flex gap-2">
                {actions?.(g.id)}
                <Button loading={saving === g.id} onClick={() => saveGroup(g.id)}>Salvar</Button>
              </div>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              {items.map((s) => (
                <div key={s.key} className={s.type === "json" ? "md:col-span-2" : ""}>
                  <Field
                    label={s.label}
                    help={
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={SOURCE[s.source].tone}>{SOURCE[s.source].label}</Badge>
                        {showEnv && s.env && <code className="text-[11px]">{s.env}</code>}
                        <span>{s.description}</span>
                        {hint?.(s)}
                        {s.source === "ui" && (
                          <button type="button" className="inline-flex items-center gap-0.5 text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg" onClick={() => onReset(s).then(() => toast(`${s.label}: voltou ao padrão.`))}>
                            <RotateCcw className="size-3" /> {resetLabel}
                          </button>
                        )}
                      </span>
                    }
                  >
                    <SettingInput s={s} value={draft[s.key]} onChange={(v) => setDraft((d) => ({ ...d, [s.key]: v }))} />
                  </Field>
                </div>
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
