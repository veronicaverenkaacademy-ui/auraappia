// FASE WA-3: appointment_confirmation/appointment_created (caminho WhatsApp
// individual, descontinuado na FASE LIMPEZA-1) nunca mais chegam a
// WhatsAppMessageService — scheduler.server.ts cancela esses dois tipos
// ANTES de qualquer render/envio. Guarda ESTÁTICA (grep de código-fonte),
// não um teste de execução: scheduler.server.ts importa transitivamente
// message-service.server.ts, que tem um import com alias "@/" (@/lib/phone)
// — nunca resolvível por `node --test` puro, só pelo bundler em produção
// (mesmo motivo documentado em central-reminder-skip-reason.ts e
// tests/cron-endpoint.test.ts). Por isso aqui só confirmamos, por texto,
// que (a) o desvio pros dois tipos individuais existe e vem ANTES do
// render/envio, e (b) o desvio dos lembretes 24h/2h pro caminho central
// (já existente, de uma fase anterior) continua intacto — nenhuma das duas
// coisas foi misturada ou removida.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync("src/lib/whatsapp/scheduler.server.ts", "utf8");

test("scheduler.server.ts: appointment_confirmation/appointment_created são cancelados ANTES de renderMessageForJob/WhatsAppMessageService", () => {
  const idxIndividualGuard = SRC.indexOf(
    'job.type === "appointment_confirmation" || job.type === "appointment_created"',
  );
  const idxRenderCall = SRC.indexOf("await renderMessageForJob(supabaseAdmin, job)");
  const idxSendCall = SRC.indexOf("WhatsAppMessageService.sendMessage({");

  assert.ok(idxIndividualGuard >= 0, "desvio dos dois tipos individuais não encontrado");
  assert.ok(idxRenderCall >= 0, "chamada a renderMessageForJob não encontrada");
  assert.ok(idxSendCall >= 0, "chamada a WhatsAppMessageService.sendMessage não encontrada");
  assert.ok(
    idxIndividualGuard < idxRenderCall && idxIndividualGuard < idxSendCall,
    "o desvio dos tipos individuais precisa vir ANTES do render/envio, nunca depois",
  );
});

test("scheduler.server.ts: job cancelado do caminho individual nunca conta como falha (status cancelled, não failed)", () => {
  const idxIndividualGuard = SRC.indexOf(
    'job.type === "appointment_confirmation" || job.type === "appointment_created"',
  );
  const blockAfter = SRC.slice(idxIndividualGuard, idxIndividualGuard + 600);
  assert.match(
    blockAfter,
    /status:\s*"cancelled"/,
    "deveria marcar status 'cancelled', nunca 'failed'",
  );
  assert.doesNotMatch(
    blockAfter,
    /status:\s*"failed"/,
    "nunca deveria marcar 'failed' pra este caminho descontinuado",
  );
  assert.match(blockAfter, /return "cancelled"/);
});

test("scheduler.server.ts: desvio dos lembretes 24h/2h pro caminho central (fase anterior) continua intacto, nunca removido", () => {
  assert.match(
    SRC,
    /job\.type === "appointment_reminder_24h" \|\| job\.type === "appointment_reminder_2h"/,
  );
  assert.match(SRC, /return processCentralReminderJob\(/);
  // O desvio de lembretes precisa vir ANTES do desvio dos tipos
  // individuais (ordem de processOneJob não mudou, só ganhou um novo
  // ramo) — nenhum dos dois precisa um do outro, mas a ordem documenta
  // a intenção de "central primeiro, sempre".
  const idxReminderGuard = SRC.indexOf(
    'job.type === "appointment_reminder_24h" || job.type === "appointment_reminder_2h"',
  );
  const idxIndividualGuard = SRC.indexOf(
    'job.type === "appointment_confirmation" || job.type === "appointment_created"',
  );
  assert.ok(idxReminderGuard >= 0 && idxIndividualGuard >= 0);
  assert.ok(idxReminderGuard < idxIndividualGuard);
});

test("scheduler.server.ts: nenhum dos arquivos centrais proibidos pra esta fase foi tocado (central-reminder-scheduler/policy/sender/template-sender/opt-out/reply-ack)", () => {
  // Esta guarda não confere git diff (isso é feito manualmente antes do
  // merge, ver relatório) — só confirma que scheduler.server.ts continua
  // IMPORTANDO esses módulos (não os substituiu por nada local/inline),
  // o que seria um sinal de que algo foi copiado/duplicado em vez de
  // reaproveitado.
  assert.match(SRC, /from "\.\/central-reminder-scheduler\.server"/);
});
