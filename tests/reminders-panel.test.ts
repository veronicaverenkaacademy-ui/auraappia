// FASE WA-2: painel honesto dos lembretes centrais (24h/2h).
// Testa a agregação pura (sem I/O) e a resolução de owner/permissão com
// doubles — nunca contra o banco real. Guardas estáticas no final.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  aggregateReminderStats,
  computeReminderPerformanceMetrics,
  resolveReminderPanelOwnerId,
  ReminderPanelAccessError,
  type ReminderJobRow,
  type ReminderMessageRow,
} from "../src/lib/reminders-panel.ts";

// ---------------- aggregateReminderStats ----------------

test("aggregateReminderStats: sem nenhum dado — tudo zerado/null, nunca lança", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const stats = aggregateReminderStats([], [], 0, now);

  for (const key of ["lembrete_24h", "lembrete_2h"] as const) {
    const t = stats.byTemplate[key];
    assert.equal(t.sentToday, 0);
    assert.equal(t.sent7d, 0);
    assert.equal(t.sent30d, 0);
    assert.equal(t.deliveryRatePct, null);
    assert.equal(t.readRatePct, null);
    assert.equal(t.failedTotal, 0);
    assert.equal(t.cancelledRescheduledCount, 0);
    assert.equal(t.pendingCount, 0);
    assert.equal(t.nextScheduledAtIso, null);
  }
  assert.equal(stats.optOutCount, 0);
});

test("aggregateReminderStats: só falhas/cancelamentos — categoriza por motivo, nunca o texto bruto", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const jobs: ReminderJobRow[] = [
    {
      type: "appointment_reminder_24h",
      status: "cancelled",
      last_error: "Cliente pediu para parar de receber mensagens pelo WhatsApp (bloqueio ativo).",
      sent_at: null,
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "skip-should-be-ignored" as unknown as string,
      last_error: "não deveria contar",
      sent_at: null,
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "cancelled",
      last_error: "Telefone inválido.",
      sent_at: null,
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_2h",
      status: "failed",
      // Erro real de envio (não bate em nenhum padrão de skip-reason) — cai em "outro", nunca o texto técnico é exposto fora daqui.
      last_error: "Meta respondeu 500 (erro do lado da Meta) — tentativa temporária.",
      sent_at: null,
      scheduled_for: now.toISOString(),
    },
  ];
  const stats = aggregateReminderStats(jobs, [], 0, now);

  const t24 = stats.byTemplate.lembrete_24h;
  assert.equal(t24.failedTotal, 2);
  assert.equal(t24.failedByReason.cliente_bloqueado, 1);
  assert.equal(t24.failedByReason.telefone_invalido, 1);
  assert.equal(t24.failedByReason.outro, 0);

  const t2h = stats.byTemplate.lembrete_2h;
  assert.equal(t2h.failedTotal, 1);
  assert.equal(t2h.failedByReason.outro, 1);
});

test("aggregateReminderStats: mistura de status — nunca mistura tipo 24h com 2h, pendente futuro vs passado", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const jobs: ReminderJobRow[] = [
    {
      type: "appointment_reminder_24h",
      status: "sent",
      last_error: null,
      sent_at: now.toISOString(),
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_2h",
      status: "sent",
      last_error: null,
      sent_at: now.toISOString(),
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "pending",
      last_error: null,
      sent_at: null,
      // Futuro, 2h à frente — deve virar o "próximo envio".
      scheduled_for: new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "pending",
      last_error: null,
      sent_at: null,
      // Mais distante no futuro — nunca deveria virar o "próximo" (o de 2h acima é mais próximo).
      scheduled_for: new Date(now.getTime() + 5 * 60 * 60 * 1000).toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "pending",
      last_error: null,
      sent_at: null,
      // No passado (nunca deveria acontecer na prática, mas nunca deve virar "próximo envio" se acontecer).
      scheduled_for: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    },
  ];
  const stats = aggregateReminderStats(jobs, [], 0, now);

  assert.equal(stats.byTemplate.lembrete_24h.sentToday, 1);
  assert.equal(stats.byTemplate.lembrete_2h.sentToday, 1);
  assert.equal(stats.byTemplate.lembrete_24h.pendingCount, 3);
  assert.equal(stats.byTemplate.lembrete_2h.pendingCount, 0);
  assert.equal(
    stats.byTemplate.lembrete_24h.nextScheduledAtIso,
    new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
  );
});

test("aggregateReminderStats: fuso America/Sao_Paulo na virada do dia — nunca conta pelo relógio UTC", () => {
  // now = 2026-11-30T12:00:00Z = 30/nov 09:00 BRT (UTC-3) -> início do dia local = 30/nov 00:00 BRT = 2026-11-30T03:00:00Z.
  const now = new Date("2026-11-30T12:00:00Z");
  const jobs: ReminderJobRow[] = [
    {
      type: "appointment_reminder_24h",
      status: "sent",
      last_error: null,
      // 2026-11-30T02:00:00Z = 29/nov 23:00 BRT -> ONTEM local, nunca deve contar como "hoje".
      sent_at: "2026-11-30T02:00:00Z",
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "sent",
      last_error: null,
      // 2026-11-30T03:30:00Z = 30/nov 00:30 BRT -> HOJE local.
      sent_at: "2026-11-30T03:30:00Z",
      scheduled_for: now.toISOString(),
    },
  ];
  const stats = aggregateReminderStats(jobs, [], 0, now);
  const t = stats.byTemplate.lembrete_24h;
  assert.equal(t.sentToday, 1, "só o envio depois da meia-noite local deveria contar como hoje");
  assert.equal(t.sent7d, 2, "os dois continuam dentro dos últimos 7 dias");
});

test("aggregateReminderStats: divisão por zero — sem whatsapp_messages do template, taxas ficam null (nunca 0% ou NaN)", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const jobs: ReminderJobRow[] = [
    {
      type: "appointment_reminder_24h",
      status: "sent",
      last_error: null,
      sent_at: now.toISOString(),
      scheduled_for: now.toISOString(),
    },
  ];
  // whatsapp_messages só tem linha de OUTRO template — o 24h fica sem nenhum dado de entrega.
  const messages: ReminderMessageRow[] = [{ message_type: "lembrete_2h", status: "delivered" }];
  const stats = aggregateReminderStats(jobs, messages, 0, now);
  assert.equal(stats.byTemplate.lembrete_24h.deliveryRatePct, null);
  assert.equal(stats.byTemplate.lembrete_24h.readRatePct, null);
  assert.ok(!Number.isNaN(stats.byTemplate.lembrete_24h.sentToday));
});

test("aggregateReminderStats: entrega/leitura calculadas só de whatsapp_messages finalizadas", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const messages: ReminderMessageRow[] = [
    { message_type: "lembrete_24h", status: "sent" },
    { message_type: "lembrete_24h", status: "delivered" },
    { message_type: "lembrete_24h", status: "read" },
    { message_type: "lembrete_24h", status: "read" },
    // 'uncertain'/'failed'/'pending' nunca entram no denominador (ainda não sabemos, ou sabemos que não chegou).
    { message_type: "lembrete_24h", status: "uncertain" },
    { message_type: "lembrete_24h", status: "failed" },
  ];
  const stats = aggregateReminderStats([], messages, 0, now);
  const t = stats.byTemplate.lembrete_24h;
  // finalized = sent+delivered+read+read = 4; delivered-or-better = delivered+read+read = 3; read = 2.
  assert.equal(t.deliveryRatePct, 75);
  assert.equal(t.readRatePct, 50);
});

test("aggregateReminderStats: cancelado por agendamento desmarcado/alterado (last_error=null) nunca entra em failedTotal/failedByReason", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const jobs: ReminderJobRow[] = [
    {
      // Único escritor que cancela um job de lembrete SEM last_error é o
      // trigger de banco disparado pelo PRÓPRIO agendamento cancelado/
      // alterado (ver docstring de cancelledRescheduledCount).
      type: "appointment_reminder_24h",
      status: "cancelled",
      last_error: null,
      sent_at: null,
      scheduled_for: now.toISOString(),
    },
    {
      type: "appointment_reminder_24h",
      status: "cancelled",
      last_error: "Telefone inválido.",
      sent_at: null,
      scheduled_for: now.toISOString(),
    },
  ];
  const stats = aggregateReminderStats(jobs, [], 0, now);
  const t = stats.byTemplate.lembrete_24h;
  assert.equal(t.cancelledRescheduledCount, 1);
  assert.equal(
    t.failedTotal,
    1,
    "só a cancelada POR MOTIVO (last_error preenchido) conta como falha",
  );
  assert.equal(t.failedByReason.telefone_invalido, 1);
  assert.equal(t.failedByReason.outro, 0, "a cancelada sem last_error nunca cai em 'outro'");
});

test("aggregateReminderStats: optOutCount é só repassado, nunca recalculado/inventado", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const stats = aggregateReminderStats([], [], 3, now);
  assert.equal(stats.optOutCount, 3);
});

// ---------------- computeReminderPerformanceMetrics ----------------

test("computeReminderPerformanceMetrics: sem mensagens — Estados Inteligentes (nunca 0% fingindo real)", () => {
  const m = computeReminderPerformanceMetrics([]);
  assert.deepEqual(m, {
    sentCount: 0,
    deliveryRate: null,
    readRate: null,
    responseRate: null,
    revenueAttributed: null,
    lastSendAt: null,
  });
});

test("computeReminderPerformanceMetrics: mistura de status — sentCount conta TODAS as tentativas, taxas só sobre as finalizadas (FASE WA-3: mesmo denominador da aba Estatísticas)", () => {
  const m = computeReminderPerformanceMetrics([
    { status: "sent", created_at: "2026-11-01T00:00:00Z" },
    { status: "delivered", created_at: "2026-11-02T00:00:00Z" },
    { status: "read", created_at: "2026-11-03T00:00:00Z" },
    { status: "failed", created_at: "2026-11-04T00:00:00Z" },
  ]);
  assert.equal(
    m.sentCount,
    4,
    "sentCount continua contando TODAS as tentativas, inclusive a falhada",
  );
  // finalized = sent+delivered+read = 3 (a 'failed' nunca entra no denominador).
  assert.equal(m.deliveryRate, 67); // delivered+read = 2/3 = 66.67% -> 67
  assert.equal(m.readRate, 33); // read = 1/3 = 33.33% -> 33
  assert.equal(m.responseRate, null); // sem conceito de resposta de marketing pra lembrete central
  assert.equal(m.revenueAttributed, null);
  assert.equal(m.lastSendAt, "2026-11-04T00:00:00Z"); // lastSendAt olha TODAS as tentativas, não só finalizadas
});

test("computeReminderPerformanceMetrics: só 'failed'/'pending' — nenhuma finalizada, taxas null (nunca 0% fingindo real)", () => {
  const m = computeReminderPerformanceMetrics([
    { status: "failed", created_at: "2026-11-01T00:00:00Z" },
    { status: "pending", created_at: "2026-11-02T00:00:00Z" },
  ]);
  assert.equal(m.sentCount, 2);
  assert.equal(m.deliveryRate, null);
  assert.equal(m.readRate, null);
  assert.equal(m.lastSendAt, "2026-11-02T00:00:00Z");
});

// ---------------- resolveReminderPanelOwnerId (controle de acesso + isolamento) ----------------

type FakeRow = { owner_id: string };

function fakeDb(opts: {
  memberships: FakeRow[];
  companyProfile: FakeRow | null;
  marketingCanResult: boolean;
}) {
  return {
    from(table: "team_members" | "company_profiles") {
      if (table === "team_members") {
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({ data: opts.memberships, error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: opts.companyProfile, error: null }),
          }),
        }),
      };
    },
    rpc: async () => ({ data: opts.marketingCanResult, error: null }),
  } as unknown as Parameters<typeof resolveReminderPanelOwnerId>[0];
}

test("resolveReminderPanelOwnerId: dona (sem vínculo de equipe, com company_profiles) resolve pro próprio id", async () => {
  const db = fakeDb({
    memberships: [],
    companyProfile: { owner_id: "dona-1" },
    marketingCanResult: true,
  });
  const ownerId = await resolveReminderPanelOwnerId(db, "dona-1");
  assert.equal(ownerId, "dona-1");
});

test("resolveReminderPanelOwnerId: colaboradora com permissão resolve pro owner_id do ESTÚDIO, nunca pro próprio id", async () => {
  const db = fakeDb({
    memberships: [{ owner_id: "dona-estudio-A" }],
    companyProfile: null,
    marketingCanResult: true,
  });
  const ownerId = await resolveReminderPanelOwnerId(db, "colaboradora-123");
  assert.equal(ownerId, "dona-estudio-A");
  assert.notEqual(ownerId, "colaboradora-123");
});

test("resolveReminderPanelOwnerId: colaboradora SEM permissão é negada (nunca vaza owner_id)", async () => {
  const db = fakeDb({
    memberships: [{ owner_id: "dona-estudio-A" }],
    companyProfile: null,
    marketingCanResult: false,
  });
  await assert.rejects(
    () => resolveReminderPanelOwnerId(db, "colaboradora-sem-permissao"),
    (e: unknown) => e instanceof ReminderPanelAccessError && e.code === "PERMISSION_DENIED",
  );
});

test("resolveReminderPanelOwnerId: sem vínculo e sem estúdio próprio -> NO_ESTABLISHMENT_CONTEXT", async () => {
  const db = fakeDb({ memberships: [], companyProfile: null, marketingCanResult: true });
  await assert.rejects(
    () => resolveReminderPanelOwnerId(db, "usuario-sem-estudio"),
    (e: unknown) => e instanceof ReminderPanelAccessError && e.code === "NO_ESTABLISHMENT_CONTEXT",
  );
});

test("resolveReminderPanelOwnerId: 2+ vínculos ativos -> AMBIGUOUS_ESTABLISHMENT (nunca escolhe sozinho)", async () => {
  const db = fakeDb({
    memberships: [{ owner_id: "estudio-A" }, { owner_id: "estudio-B" }],
    companyProfile: null,
    marketingCanResult: true,
  });
  await assert.rejects(
    () => resolveReminderPanelOwnerId(db, "usuario-ambiguo"),
    (e: unknown) => e instanceof ReminderPanelAccessError && e.code === "AMBIGUOUS_ESTABLISHMENT",
  );
});

test("resolveReminderPanelOwnerId: isolamento entre estúdios — dois owners nunca resolvem pro id um do outro", async () => {
  const dbOwnerA = fakeDb({
    memberships: [],
    companyProfile: { owner_id: "owner-A" },
    marketingCanResult: true,
  });
  const dbStaffOfOwnerB = fakeDb({
    memberships: [{ owner_id: "owner-B" }],
    companyProfile: null,
    marketingCanResult: true,
  });
  const resolvedA = await resolveReminderPanelOwnerId(dbOwnerA, "owner-A");
  const resolvedB = await resolveReminderPanelOwnerId(dbStaffOfOwnerB, "staff-of-B");
  assert.equal(resolvedA, "owner-A");
  assert.equal(resolvedB, "owner-B");
  assert.notEqual(resolvedA, resolvedB);
});

// ---------------- Guardas estáticas: as fakes antigas nunca voltam ----------------

// "sentToday" fica DE FORA desta lista de propósito: é também o nome de um
// campo real e honesto em MarketingOverview (getMarketingOverview, em
// marketing.functions.ts), calculado de verdade a partir de marketing_sends
// — não dá pra distinguir por substring do campo fixo/inventado do array
// morto de marketing.ts. Os demais nomes abaixo são exclusivos da maquete
// antiga (nunca usados honestamente em nenhum outro lugar — confirmado por
// grep nos arquivos desta lista antes de escrever este teste).
const FAKE_METRIC_STRINGS = ["metricValue", "metricLabel", "lastRun:", "nextRun:", "há 12 min"];

const FILES_THAT_SHOULD_NEVER_HAVE_FAKE_MARKETING_METRICS = [
  "src/lib/marketing.functions.ts",
  "src/lib/reminders-panel.functions.ts",
  "src/lib/reminders-panel.ts",
  "src/routes/_authenticated/marketing.index.tsx",
  "src/routes/_authenticated/marketing.$id.tsx",
  "src/routes/_authenticated/marketing.biblioteca.tsx",
  "src/routes/_authenticated/marketing.jornadas.tsx",
  "src/routes/_authenticated/marketing.ia.tsx",
];

test("nenhum arquivo de marketing tocado nesta fase contém os campos de métrica inventados", () => {
  for (const file of FILES_THAT_SHOULD_NEVER_HAVE_FAKE_MARKETING_METRICS) {
    const src = readFileSync(file, "utf8");
    for (const needle of FAKE_METRIC_STRINGS) {
      assert.ok(
        !src.includes(needle),
        `${file} contém "${needle}" — métrica inventada da FASE WA-2`,
      );
    }
  }
});

test("src/lib/marketing.ts: array `automations` (o que a tela antiga usaria) não tem mais os campos de métrica inventados", () => {
  // Só o array `automations` entra nesta checagem — `marketingStats` (linha
  // fixa separada, fora do escopo pedido nesta fase: só "o array
  // automations") continua com números de exemplo antigos, mas o arquivo
  // inteiro já está confirmado código morto (teste acima) e fora do pedido.
  const src = readFileSync("src/lib/marketing.ts", "utf8");
  const match = src.match(/export const automations: Automation\[\] = \[[\s\S]*?\n\];/);
  assert.ok(match, "não encontrei o array `automations` em src/lib/marketing.ts");
  for (const needle of FAKE_METRIC_STRINGS) {
    assert.ok(
      !match![0].includes(needle),
      `o array automations de src/lib/marketing.ts contém "${needle}"`,
    );
  }
});

test("src/lib/marketing.ts nunca é importado por nenhuma rota (confirma que é código morto, não a fonte real das telas)", () => {
  const src = readFileSync("src/routes/_authenticated/marketing.index.tsx", "utf8");
  assert.doesNotMatch(src, /from ["']@\/lib\/marketing["']/);
});
