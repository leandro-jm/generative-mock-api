import { useQuery } from "@tanstack/react-query";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { ApiError, get, type SetupStatus } from "./lib/api";
import { SessionCtx, type Session } from "./lib/session";
import { Loading } from "./components/ui";
import { Layout } from "./components/Layout";
import { SetupPage } from "./pages/Setup";
import { LoginPage } from "./pages/Login";
import { DashboardPage } from "./pages/Dashboard";
import { ModulesPage } from "./pages/Modules";
import { ModulePage } from "./pages/Module";
import { GalleryPage } from "./pages/Gallery";
import { AiPage } from "./pages/Ai";
import { DocsPage } from "./pages/Docs";
import { ApiKeysPage } from "./pages/ApiKeys";
import { UsersPage } from "./pages/Users";
import { SettingsPage } from "./pages/Settings";
import { SignupPage } from "./pages/Signup";
import { AccountPage } from "./pages/Account";
import { AuditPage } from "./pages/Audit";

export function App() {
  const location = useLocation();
  const setup = useQuery({ queryKey: ["setup-status"], queryFn: () => get<SetupStatus>("/admin-api/setup/status") });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await get<Session>("/admin-api/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    enabled: setup.data?.needsSetup === false,
  });

  if (setup.isLoading || (setup.data?.needsSetup === false && me.isLoading)) return <Loading />;
  if (setup.data?.needsSetup) return location.pathname === "/setup" ? <SetupPage tokenRequired={setup.data.setupTokenRequired} minPasswordLength={setup.data.minPasswordLength} /> : <Navigate to="/setup" replace />;
  if (!me.data) {
    const appName = setup.data?.appName ?? "Mock API";
    const signup = setup.data?.signup ?? "closed";
    const minPasswordLength = setup.data?.minPasswordLength ?? 10;
    return (
      <Routes>
        <Route path="/login" element={<LoginPage appName={appName} signup={signup} />} />
        {signup === "open" && <Route path="/cadastro" element={<SignupPage appName={appName} minPasswordLength={minPasswordLength} />} />}
        {signup !== "closed" && <Route path="/convite/:token" element={<SignupPage appName={appName} minPasswordLength={minPasswordLength} />} />}
        <Route path="*" element={<Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />} />
      </Routes>
    );
  }
  const admin = me.data.user.role === "admin";
  return (
    <SessionCtx.Provider value={me.data}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="modulos" element={<ModulesPage />} />
          <Route path="modulos/:slug" element={<ModulePage />} />
          <Route path="views" element={<GalleryPage />} />
          <Route path="ia" element={<AiPage />} />
          <Route path="documentacao" element={<DocsPage />} />
          <Route path="api-keys" element={<ApiKeysPage />} />
          <Route path="conta" element={<AccountPage />} />
          {admin && <Route path="usuarios" element={<UsersPage />} />}
          {admin && <Route path="configuracoes" element={<SettingsPage />} />}
          {admin && <Route path="auditoria" element={<AuditPage />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </SessionCtx.Provider>
  );
}
