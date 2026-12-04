import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { del, get, post, put, type SettingGroup, type SettingView } from "../lib/api";
import { Button, Card, Loading, PageHeader, useToast } from "../components/ui";
import { SettingsGroups } from "../components/SettingsForm";

interface SettingsResponse {
  groups: SettingGroup[];
  settings: SettingView[];
  boot: { port: number; dataDir: string; trustProxy: number | string | false; appSecret: string; setupToken: boolean; production: boolean };
}

const SCOPE_HINT: Partial<Record<SettingView["scope"], string>> = {
  workspace: "Padrão para todos os workspaces; cada conta pode mudar o seu em Minha conta.",
  user: "Usada por admins (e por todos, se compartilhar a chave). Cada usuário pode cadastrar a sua em Minha conta.",
};

export function SettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ["settings"], queryFn: () => get<SettingsResponse>("/admin-api/settings") });
  const [testing, setTesting] = useState(false);

  if (isLoading || !data) return <Loading />;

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
      <PageHeader
        title="Configurações da instância"
        description="Valem para o servidor inteiro e só admins mudam. Precedência: valor salvo na tela > variável de ambiente > padrão. O que cada conta ajusta no próprio workspace fica em Minha conta."
        actions={<a href="/admin-api/settings/export" download><Button variant="secondary"><Download className="size-4" /> Exportar .env</Button></a>}
      />
      <SettingsGroups
        groups={data.groups}
        settings={data.settings}
        onSave={async (values) => {
          await put("/admin-api/settings", { values });
          await qc.invalidateQueries();
        }}
        onReset={async (s) => {
          await del(`/admin-api/settings/${s.key}`);
          await qc.invalidateQueries({ queryKey: ["settings"] });
        }}
        hint={(s) => (SCOPE_HINT[s.scope] ? <span className="text-fg-3 italic">{SCOPE_HINT[s.scope]}</span> : null)}
        actions={(g) => (g === "ai" ? <Button variant="secondary" loading={testing} onClick={testAi}>Testar conexão</Button> : null)}
      />
      <Card className="p-5">
        <h2 className="font-semibold">Só por variável de ambiente</h2>
        <p className="text-sm text-fg-2">Precisam existir antes de o app subir. No Dokploy, ficam na aba Environment.</p>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="font-mono text-xs text-fg-3">APP_SECRET</dt><dd>{data.boot.appSecret}</dd></div>
          <div><dt className="font-mono text-xs text-fg-3">PORT</dt><dd>{data.boot.port}</dd></div>
          <div><dt className="font-mono text-xs text-fg-3">DATA_DIR</dt><dd className="break-all">{data.boot.dataDir}</dd></div>
          <div><dt className="font-mono text-xs text-fg-3">TRUST_PROXY</dt><dd>{data.boot.trustProxy === false ? "nenhum proxy" : String(data.boot.trustProxy)}</dd></div>
          <div><dt className="font-mono text-xs text-fg-3">SETUP_TOKEN</dt><dd>{data.boot.setupToken ? "definido" : "não definido"}</dd></div>
          <div><dt className="font-mono text-xs text-fg-3">NODE_ENV</dt><dd>{data.boot.production ? "production" : "development"}</dd></div>
        </dl>
      </Card>
    </div>
  );
}
