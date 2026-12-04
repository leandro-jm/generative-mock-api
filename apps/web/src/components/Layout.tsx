import { useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, Boxes, KeyRound, LayoutDashboard, LayoutGrid, LogOut, Menu, ScrollText, Settings, Sparkles, UserCircle, Users } from "lucide-react";
import { post } from "../lib/api";
import { useSession } from "../lib/session";
import { Button, CopyButton, Logo, ThemeSelector, cx } from "./ui";

const NAV = [
  { to: "/", label: "Painel", icon: LayoutDashboard, end: true },
  { to: "/modulos", label: "Módulos", icon: Boxes },
  { to: "/views", label: "Galeria de views", icon: LayoutGrid },
  { to: "/ia", label: "Gerar com IA", icon: Sparkles },
  { to: "/documentacao", label: "Documentação", icon: BookOpen },
  { to: "/api-keys", label: "API Keys", icon: KeyRound },
  { to: "/conta", label: "Minha conta", icon: UserCircle },
  { to: "/usuarios", label: "Usuários", icon: Users, admin: true },
  { to: "/configuracoes", label: "Instância", icon: Settings, admin: true },
  { to: "/auditoria", label: "Auditoria", icon: ScrollText, admin: true },
];

export function Layout() {
  const { user, workspace, appName, secretGenerated } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const logout = async () => {
    await post("/admin-api/logout");
    qc.clear();
    navigate("/login");
    location.reload();
  };

  return (
    <div className="min-h-screen lg:flex">
      <aside className={cx("fixed inset-y-0 left-0 z-50 w-60 shrink-0 border-r border-line bg-side transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0", open ? "translate-x-0" : "-translate-x-full")}>
        <div className="flex h-14 items-center gap-2 border-b border-line px-4">
          <Logo className="size-7 shrink-0 text-fg" />
          <span className="truncate font-semibold tracking-tight">{appName}</span>
        </div>
        <div className="flex items-center gap-1 border-b border-line px-4 py-2" title="URL base das suas APIs">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-2">@{workspace.handle}</span>
          <CopyButton text={`${location.origin}${workspace.apiBase}`} />
        </div>
        <nav className="space-y-0.5 p-3">
          {NAV.filter((n) => !n.admin || user.role === "admin").map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className={({ isActive }) => cx("flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium", isActive ? "bg-surface-3 text-fg" : "text-fg-2 hover:bg-hover hover:text-fg")}>
              <n.icon className="size-4" />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="absolute inset-x-0 bottom-0 border-t border-line p-3">
          <NavLink to="/conta" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-hover">
            <UserCircle className="size-8 text-fg-3" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user.name}</span>
              <span className="block truncate text-xs text-fg-3">{user.role === "admin" ? "admin" : user.email}</span>
            </span>
          </NavLink>
          <div className="mt-1 flex items-center gap-1">
            <Button variant="ghost" size="sm" className="flex-1 justify-start" onClick={logout}>
              <LogOut className="size-3.5" /> Sair
            </Button>
            <ThemeSelector up />
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-40 bg-[var(--backdrop)] lg:hidden" onClick={() => setOpen(false)} />}
      <div className="min-w-0 flex-1">
        <header className="flex h-14 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Menu">
            <Menu className="size-5" />
          </button>
          <Logo className="size-6 text-fg" />
          <span className="flex-1 truncate font-semibold tracking-tight">{appName}</span>
          <ThemeSelector />
        </header>
        {secretGenerated && user.role === "admin" && (
          <div className="border-b border-warning-border bg-warning-dim px-6 py-2 text-xs text-warning">
            APP_SECRET não está definido: o servidor gerou um e guardou no volume de dados. Em produção, defina APP_SECRET no ambiente (Dokploy → Environment).
          </div>
        )}
        <main className="mx-auto max-w-7xl p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
