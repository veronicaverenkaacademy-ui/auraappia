// FASE WA-2 — lógica PURA (sem I/O, sem import com alias "@/") do painel
// honesto dos lembretes centrais (24h/2h). Separado de
// reminders-panel.functions.ts (que tem createServerFn + imports com "@/",
// resolvidos só pelo bundler) pelo mesmo motivo documentado em
// central-reminder-skip-reason.ts: poder ser importado direto por
// `node --test`, sem depender do bundler.
//
// Reaproveita módulos já existentes em src/lib/whatsapp/** (leitura — este
// arquivo nunca escreve lá) e src/lib/aura-metrics/time.ts (leitura — só o
// helper de fuso já usado em outras partes do app, por pedido explícito de
// não criar outro). Ambos os arquivos reaproveitados também não têm
// imports com alias, por isso o caminho relativo funciona sob `node` puro.
import {
  categorizeReminderSkipReason,
  emptyReminderSkipCounts,
  REMINDER_SKIP_CATEGORIES,
  type ReminderSkipCategory,
} from "./whatsapp/central-reminder-skip-reason.ts";
import { AURA_TZ, startOfDayBR } from "./aura-metrics/time.ts";

export { REMINDER_SKIP_CATEGORIES };
export type { ReminderSkipCategory };

// ---- Tipos ----

export type ReminderTemplateKey = "lembrete_24h" | "lembrete_2h";

export const REMINDER_TEMPLATE_KEYS: readonly ReminderTemplateKey[] = [
  "lembrete_24h",
  "lembrete_2h",
];

export const REMINDER_TEMPLATE_LABEL: Record<ReminderTemplateKey, string> = {
  lembrete_24h: "Lembrete 24h antes",
  lembrete_2h: "Lembrete 2h antes",
};

/** Rótulo em português simples pra cada categoria de central-reminder-skip-reason.ts — nunca o texto técnico. */
export const REMINDER_SKIP_CATEGORY_LABEL: Record<ReminderSkipCategory, string> = {
  status_inelegivel: "Agendamento não está mais ativo",
  cliente_ja_confirmou: "Cliente já confirmou presença",
  automacao_nao_pronta: "Automação ainda não aprovada",
  telefone_invalido: "Telefone inválido",
  modo_teste: "Modo teste (fora da lista de testes)",
  chave_geral_desligada: "Lembretes desligados no sistema",
  atraso_excedido: "Atraso excedido (perto demais do horário)",
  incidente_aberto: "Incidente aberto no envio",
  data_nao_confere: "Data não confere mais",
  cliente_bloqueado: "Cliente pediu para parar de receber",
  outro: "Outro motivo (sem detalhe disponível)",
};

/** Linha mínima de notification_jobs usada pela agregação (nunca inclui recipient_phone/message). */
export type ReminderJobRow = {
  type: string;
  status: string;
  last_error: string | null;
  sent_at: string | null;
  scheduled_for: string;
};

/** Linha mínima de whatsapp_messages usada pela agregação (nunca inclui recipient_phone/content). */
export type ReminderMessageRow = {
  message_type: string;
  status: string;
};

export type ReminderTemplateStats = {
  /** Contagens de jobs com status='sent' (sent_at dentro da janela). */
  sentToday: number;
  sent7d: number;
  sent30d: number;
  /** null = nenhum dado de entrega/leitura confiável nesta janela (nunca mostrar 0% fingindo que é real). */
  deliveryRatePct: number | null;
  readRatePct: number | null;
  /**
   * Falhas/cancelamentos REAIS agrupados por motivo (status IN
   * ('failed','cancelled') com last_error preenchido — regra de negócio ou
   * erro técnico de envio), nunca o texto técnico bruto. NUNCA inclui o
   * cancelamento por horário desmarcado/alterado — esse fica em
   * `cancelledRescheduledCount` (FASE WA-3), que não é uma falha.
   */
  failedByReason: Record<ReminderSkipCategory, number>;
  failedTotal: number;
  /**
   * FASE WA-3: jobs 'cancelled' SEM last_error — o único escritor que
   * cancela um job de lembrete assim é o trigger de banco
   * enqueue_appointment_whatsapp_jobs() (20260817200000...sql:49-55),
   * disparado só quando o PRÓPRIO agendamento foi cancelado/alterado.
   * Nunca é uma falha de envio — separado de failedTotal/failedByReason pra
   * não aparecer como "falha" no painel.
   */
  cancelledRescheduledCount: number;
  /** Jobs ainda pendentes (aguardando o horário de disparo ou retry). */
  pendingCount: number;
  /** ISO do próximo envio agendado (menor scheduled_for pendente futuro), ou null se não houver nenhum. */
  nextScheduledAtIso: string | null;
};

export type ReminderPanelStats = {
  generatedAtIso: string;
  byTemplate: Record<ReminderTemplateKey, ReminderTemplateStats>;
  /** Total de clientes deste salão com bloqueio de opt-out ATIVO — só a contagem, nunca a lista. */
  optOutCount: number;
};

function emptyTemplateStats(): ReminderTemplateStats {
  return {
    sentToday: 0,
    sent7d: 0,
    sent30d: 0,
    deliveryRatePct: null,
    readRatePct: null,
    failedByReason: emptyReminderSkipCounts(),
    failedTotal: 0,
    cancelledRescheduledCount: 0,
    pendingCount: 0,
    nextScheduledAtIso: null,
  };
}

const JOB_TYPE_FOR_TEMPLATE: Record<ReminderTemplateKey, string> = {
  lembrete_24h: "appointment_reminder_24h",
  lembrete_2h: "appointment_reminder_2h",
};

/**
 * Agregação pura (sem I/O): dado os jobs/mensagens já lidos (de UM owner,
 * filtro aplicado por quem chama) e "agora", calcula as estatísticas por
 * template. Nunca lança por falta de dado — estúdio sem nenhum envio
 * devolve tudo zerado/null, nunca um erro.
 */
export function aggregateReminderStats(
  jobs: ReminderJobRow[],
  messages: ReminderMessageRow[],
  optOutCount: number,
  now: Date,
): ReminderPanelStats {
  const todayStart = startOfDayBR(now, AURA_TZ).getTime();
  const sevenDaysStart = todayStart - 6 * 24 * 60 * 60 * 1000;
  const thirtyDaysStart = todayStart - 29 * 24 * 60 * 60 * 1000;

  const byTemplate: Record<ReminderTemplateKey, ReminderTemplateStats> = {
    lembrete_24h: emptyTemplateStats(),
    lembrete_2h: emptyTemplateStats(),
  };

  for (const key of REMINDER_TEMPLATE_KEYS) {
    const jobType = JOB_TYPE_FOR_TEMPLATE[key];
    const stats = byTemplate[key];

    for (const job of jobs) {
      if (job.type !== jobType) continue;

      if (job.status === "sent" && job.sent_at) {
        const sentMs = new Date(job.sent_at).getTime();
        if (sentMs >= todayStart) stats.sentToday++;
        if (sentMs >= sevenDaysStart) stats.sent7d++;
        if (sentMs >= thirtyDaysStart) stats.sent30d++;
      }

      if (job.status === "cancelled" && job.last_error === null) {
        // Cancelado pelo trigger de banco porque o PRÓPRIO agendamento foi
        // desmarcado/alterado — nunca uma falha de envio (ver docstring de
        // cancelledRescheduledCount).
        stats.cancelledRescheduledCount++;
      } else if (job.status === "failed" || job.status === "cancelled") {
        const category = categorizeReminderSkipReason(job.last_error) ?? "outro";
        stats.failedByReason[category]++;
        stats.failedTotal++;
      }

      if (job.status === "pending") {
        stats.pendingCount++;
        const scheduledMs = new Date(job.scheduled_for).getTime();
        if (scheduledMs >= now.getTime()) {
          if (
            stats.nextScheduledAtIso === null ||
            scheduledMs < new Date(stats.nextScheduledAtIso).getTime()
          ) {
            stats.nextScheduledAtIso = new Date(scheduledMs).toISOString();
          }
        }
      }
    }

    // Entrega/leitura: só a partir de whatsapp_messages (quem tem o status
    // real do webhook da Meta) — nunca aproxima a partir de notification_jobs.
    const messagesForTemplate = messages.filter((m) => m.message_type === key);
    const deliveredOrBetter = messagesForTemplate.filter((m) =>
      ["delivered", "read"].includes(m.status),
    ).length;
    const read = messagesForTemplate.filter((m) => m.status === "read").length;
    // Denominador: só mensagens que chegaram a um status final conhecido
    // (sent/delivered/read) — 'pending'/'uncertain'/'failed' não entram,
    // porque ainda não sabemos (ou sabemos que não chegou) se seriam
    // entregues. Sem isso, nenhum dado confiável nesta janela -> null.
    const finalized = messagesForTemplate.filter((m) =>
      ["sent", "delivered", "read"].includes(m.status),
    ).length;
    if (finalized > 0) {
      stats.deliveryRatePct = Math.round((deliveredOrBetter / finalized) * 100);
      stats.readRatePct = Math.round((read / finalized) * 100);
    }
  }

  return {
    generatedAtIso: now.toISOString(),
    byTemplate,
    optOutCount,
  };
}

// ---- Resolução de owner/permissão (nunca aceita owner_id do cliente) ----

export class ReminderPanelAccessError extends Error {
  code: "NO_ESTABLISHMENT_CONTEXT" | "AMBIGUOUS_ESTABLISHMENT" | "PERMISSION_DENIED";
  constructor(code: ReminderPanelAccessError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export type OwnerResolutionDb = {
  from(table: "team_members"): {
    select(cols: string): {
      eq(
        col: string,
        val: string,
      ): {
        in(
          col: string,
          vals: readonly string[],
        ): PromiseLike<{
          data: Array<{ owner_id: string }> | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  from(table: "company_profiles"): {
    select(cols: string): {
      eq(
        col: string,
        val: string,
      ): {
        maybeSingle(): PromiseLike<{
          data: { owner_id: string } | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  rpc(
    fn: "marketing_can",
    args: { _owner_id: string; _action: string },
  ): PromiseLike<{ data: boolean | null; error: { message: string } | null }>;
};

/**
 * Descobre o owner_id do estúdio pra este painel (dona OU colaboradora com
 * permissão 'marketing'/'view') e confirma a permissão via marketing_can()
 * (mesma função já usada pelas RLS de automations/journeys — ver
 * supabase/migrations/20261006124829_automations_staff_permissions.sql).
 * Nunca decide identidade a partir de nada que vem do cliente — só
 * `userId`, que vem do token JWT verificado pelo middleware.
 */
export async function resolveReminderPanelOwnerId(
  db: OwnerResolutionDb,
  userId: string,
): Promise<string> {
  const { data: memberships, error: membershipsErr } = await db
    .from("team_members")
    .select("owner_id")
    .eq("user_id", userId)
    .in("status", ["active", "vacation"]);
  if (membershipsErr) throw new Error(membershipsErr.message);
  const rows = memberships ?? [];

  let candidateOwnerId: string;
  if (rows.length === 0) {
    const { data: profile, error: profileErr } = await db
      .from("company_profiles")
      .select("owner_id")
      .eq("owner_id", userId)
      .maybeSingle();
    if (profileErr) throw new Error(profileErr.message);
    if (!profile) {
      throw new ReminderPanelAccessError(
        "NO_ESTABLISHMENT_CONTEXT",
        "Não encontramos um estúdio vinculado a esta conta.",
      );
    }
    candidateOwnerId = userId;
  } else if (rows.length > 1) {
    throw new ReminderPanelAccessError(
      "AMBIGUOUS_ESTABLISHMENT",
      "Esta conta está vinculada a mais de um estúdio — não conseguimos decidir qual mostrar.",
    );
  } else {
    candidateOwnerId = rows[0].owner_id;
  }

  const { data: allowed, error: permErr } = await db.rpc("marketing_can", {
    _owner_id: candidateOwnerId,
    _action: "view",
  });
  if (permErr) throw new Error(permErr.message);
  if (!allowed) {
    throw new ReminderPanelAccessError(
      "PERMISSION_DENIED",
      "Você não tem permissão para ver os lembretes deste estúdio.",
    );
  }
  return candidateOwnerId;
}

/** Mensagem amigável, sem detalhe técnico, pra cada código de erro de acesso. */
export function reminderPanelAccessErrorMessage(code: ReminderPanelAccessError["code"]): string {
  switch (code) {
    case "NO_ESTABLISHMENT_CONTEXT":
      return "Não encontramos um estúdio vinculado à sua conta.";
    case "AMBIGUOUS_ESTABLISHMENT":
      return "Sua conta está vinculada a mais de um estúdio — fale com o suporte para resolver.";
    case "PERMISSION_DENIED":
      return "Você não tem permissão para ver os lembretes deste estúdio.";
  }
}

// ---- Métricas básicas (mesmo formato de PerformanceMetrics do Sistema A) ----
//
// listAutomations/getAutomation (marketing.functions.ts) calculam
// `metrics` a partir de marketing_sends pra toda automação — mas as duas
// automações de sistema que de fato enviam (lembrete_24h/lembrete_2h) nunca
// escrevem em marketing_sends (o envio é pelo caminho central, que grava em
// whatsapp_messages). Sem este ajuste, as duas sempre mostrariam "nunca
// executou" mesmo tendo envios reais. Esta função computa o MESMO formato
// (PerformanceMetrics) a partir de whatsapp_messages, pra marketing.functions.ts
// substituir só pra essas duas, sem mudar os cards de UI existentes.
export type BasicPerformanceMetrics = {
  sentCount: number;
  deliveryRate: number | null;
  readRate: number | null;
  responseRate: number | null;
  revenueAttributed: number | null;
  lastSendAt: string | null;
};

type MessageRowForMetrics = { status: string; created_at: string };

/**
 * Pura: dado as linhas de whatsapp_messages JÁ FILTRADAS por owner/template,
 * calcula as métricas. `sentCount` é o total de tentativas (todas as
 * linhas, qualquer status) — o que o card "Enviadas" já mostrava antes.
 *
 * FASE WA-3 (consistência do painel): deliveryRate/readRate agora usam o
 * MESMO denominador que a aba Estatísticas estendida
 * (aggregateReminderStats em whatsapp_messages) — só mensagens com status
 * FINAL conhecido (sent/delivered/read), nunca 'pending'/'failed'/
 * 'uncertain' (ainda não sabemos, ou sabemos que não chegou). Sem isso, uma
 * tentativa que falhou de verdade entrava no denominador e inflava a taxa
 * de "não entregues" — os dois cartões (resumo e aba) agora concordam.
 */
export function computeReminderPerformanceMetrics(
  messages: MessageRowForMetrics[],
): BasicPerformanceMetrics {
  const sentCount = messages.length;
  const lastSendAt =
    sentCount === 0
      ? null
      : messages.reduce(
          (max, m) => (m.created_at > max ? m.created_at : max),
          messages[0].created_at,
        );

  const finalized = messages.filter((m) => ["sent", "delivered", "read"].includes(m.status));
  if (finalized.length === 0) {
    return {
      sentCount,
      deliveryRate: null,
      readRate: null,
      responseRate: null,
      revenueAttributed: null,
      lastSendAt,
    };
  }
  const delivered = finalized.filter((m) => ["delivered", "read"].includes(m.status)).length;
  const read = finalized.filter((m) => m.status === "read").length;
  return {
    sentCount,
    deliveryRate: Math.round((delivered / finalized.length) * 100),
    readRate: Math.round((read / finalized.length) * 100),
    // Sem conceito de "resposta de marketing" pra lembrete central (a
    // confirmação por botão é um fluxo diferente, de agendamento — nunca
    // misturar os dois) e sem atribuição de receita implementada ainda.
    responseRate: null,
    revenueAttributed: null,
    lastSendAt,
  };
}
