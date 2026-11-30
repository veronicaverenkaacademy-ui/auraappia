// FASE WA-2 — painel HONESTO dos lembretes centrais (24h/2h). Lê
// notification_jobs e whatsapp_messages (service_role-only — REVOKE de
// authenticated, ver supabase/migrations/20260811090000_whatsapp_evolution_mvp.sql)
// através de supabaseAdmin, SÓ para o owner_id resolvido a partir do usuário
// autenticado (nunca aceito do cliente). Nunca devolve telefone, nome
// completo ou texto de mensagem de cliente — só contagens agregadas.
//
// A lógica pura (agregação, resolução de owner/permissão, métricas) vive em
// reminders-panel.ts (sem imports com alias "@/", testável direto por
// `node --test`) — este arquivo só acrescenta o que precisa do bundler
// (createServerFn, requireSupabaseAuth, supabaseAdmin) e reexporta tudo
// pra quem consome (marketing.functions.ts, marketing.$id.tsx).
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  listActiveBlocksForOwner,
  type OptOutRecipientsDb,
} from "@/lib/whatsapp/central-opt-out.server.ts";
import {
  aggregateReminderStats,
  computeReminderPerformanceMetrics,
  resolveReminderPanelOwnerId,
  reminderPanelAccessErrorMessage,
  ReminderPanelAccessError,
  REMINDER_TEMPLATE_KEYS,
  type ReminderTemplateKey,
  type ReminderPanelStats,
  type OwnerResolutionDb,
  type BasicPerformanceMetrics,
} from "@/lib/reminders-panel.ts";

export * from "@/lib/reminders-panel.ts";

// ---- Métricas básicas por template/owner (I/O via supabaseAdmin) ----

const METRICS_WINDOW_DAYS = 30;

/** Busca (supabaseAdmin) e calcula as métricas reais de UM template, pra UM owner — nunca aceita owner_id do cliente. */
export async function fetchReminderPerformanceMetrics(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseAdmin: any,
  ownerId: string,
  templateKey: ReminderTemplateKey,
): Promise<BasicPerformanceMetrics> {
  const windowStartIso = new Date(
    Date.now() - METRICS_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { data, error } = await supabaseAdmin
    .from("whatsapp_messages")
    .select("status, created_at")
    .eq("owner_id", ownerId)
    .eq("provider", "meta_cloud_api_central")
    .eq("message_type", templateKey)
    .gte("created_at", windowStartIso)
    .limit(5000);
  if (error) throw new Error(error.message);
  return computeReminderPerformanceMetrics(data ?? []);
}

// ---- Server function ----

const WINDOW_DAYS = 30;
const MAX_ROWS = 5000;

export const getReminderStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReminderPanelStats> => {
    let ownerId: string;
    try {
      ownerId = await resolveReminderPanelOwnerId(
        context.supabase as unknown as OwnerResolutionDb,
        context.userId,
      );
    } catch (e) {
      if (e instanceof ReminderPanelAccessError) {
        throw new Error(reminderPanelAccessErrorMessage(e.code));
      }
      throw new Error("Não foi possível verificar sua permissão agora.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = new Date();
    const windowStartIso = new Date(
      now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();

    const [{ data: jobRows, error: jobsErr }, { data: messageRows, error: messagesErr }] =
      await Promise.all([
        supabaseAdmin
          .from("notification_jobs")
          .select("type, status, last_error, sent_at, scheduled_for")
          .eq("owner_id", ownerId)
          .in("type", ["appointment_reminder_24h", "appointment_reminder_2h"])
          .gte("created_at", windowStartIso)
          .order("created_at", { ascending: false })
          .limit(MAX_ROWS),
        supabaseAdmin
          .from("whatsapp_messages")
          .select("message_type, status")
          .eq("owner_id", ownerId)
          .eq("provider", "meta_cloud_api_central")
          .in("message_type", REMINDER_TEMPLATE_KEYS as string[])
          .gte("created_at", windowStartIso)
          .order("created_at", { ascending: false })
          .limit(MAX_ROWS),
      ]);
    if (jobsErr) throw new Error("Não foi possível carregar os lembretes agora.");
    if (messagesErr) throw new Error("Não foi possível carregar os lembretes agora.");

    // Jobs pendentes futuros podem ter sido criados há até 48h (LOOKAHEAD_HOURS
    // em central-reminder-scheduler.server.ts) mas continuam 'pending' por
    // muito mais tempo se o estúdio tiver poucos agendamentos — a janela de
    // `created_at` acima já cobre isso com folga (30 dias >> 48h).
    const optOutCount = (
      await listActiveBlocksForOwner(supabaseAdmin as unknown as OptOutRecipientsDb, ownerId)
    ).length;

    return aggregateReminderStats(jobRows ?? [], messageRows ?? [], optOutCount, now);
  });
