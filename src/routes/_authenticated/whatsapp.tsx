import { createFileRoute, Link, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";

// FASE LIMPEZA-1 (somente interface): a conexão individual de WhatsApp e a
// Recepcionista IA saíram do app (ver levantamento WA-1/WA-1b) — nenhuma
// profissional jamais conectou um WhatsApp individual. Esta rota (e as
// filhas /whatsapp/index, /whatsapp/$id, /whatsapp/config) ficam
// inalcançáveis via beforeLoad, sem apagar nada do arquivo nem do
// componente — reversível revertendo este commit. Os lembretes de verdade
// continuam saindo pelo número central da AURA (src/lib/whatsapp/central-*),
// não tocado nesta fase.
export const Route = createFileRoute("/_authenticated/whatsapp")({
  beforeLoad: () => {
    throw redirect({ to: "/mais" });
  },
  head: () => ({
    meta: [
      { title: "WhatsApp — AURA IA" },
      {
        name: "description",
        content:
          "Recepcionista virtual inteligente da AURA no WhatsApp: agendamentos, lembretes e atendimento 24h.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: WhatsAppLayout,
});

function WhatsAppLayout() {
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const isConfig = pathname.startsWith("/whatsapp/config");
  const isConversation = /^\/whatsapp\/[^/]+$/.test(pathname) && !isConfig;
  const isInbox = pathname === "/whatsapp" || isConversation;

  return (
    <AppShell title="WhatsApp" className="pb-24 md:pb-12">
      <div className="border-b border-border/50 px-4 md:px-8">
        <nav className="flex gap-1 -mb-px overflow-x-auto no-scrollbar">
          <Tab to="/whatsapp" active={isInbox}>
            Conversas
          </Tab>
          <Tab to="/whatsapp/config" active={isConfig}>
            Conexão &amp; IA
          </Tab>
        </nav>
      </div>
      <Outlet />
    </AppShell>
  );
}

function Tab({ to, active, children }: { to: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      className={
        "px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition " +
        (active
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground")
      }
    >
      {children}
    </Link>
  );
}
