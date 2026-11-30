// FASE WA-3: destino do aviso do sino ao ser tocado. resolveNotificationNavigationTarget
// é pura (sem I/O) — pode importar direto por caminho relativo, sem bundler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveNotificationNavigationTarget } from "../src/lib/notifications-navigation.ts";

test("unanswered_message COM client_id (telefone casou com cliente do estúdio): abre a ficha da cliente", () => {
  const target = resolveNotificationNavigationTarget({
    kind: "unanswered_message",
    appointment_id: "appt-1",
    client_id: "client-1",
  });
  assert.deepEqual(target, { kind: "client", clientId: "client-1" });
});

test("unanswered_message SEM client_id (sem casamento): null — nunca um link quebrado (nunca /whatsapp)", () => {
  const target = resolveNotificationNavigationTarget({
    kind: "unanswered_message",
    appointment_id: null,
    client_id: null,
  });
  assert.equal(target, null);
});

test("unanswered_message com appointment_id mas sem client_id: ainda null (nunca cai pra agenda por engano)", () => {
  const target = resolveNotificationNavigationTarget({
    kind: "unanswered_message",
    appointment_id: "appt-2",
    client_id: null,
  });
  assert.equal(target, null);
});

test("client_reschedule_requested (outro kind) com appointment_id: continua abrindo o detalhe na Agenda, como antes da FASE WA-3", () => {
  const target = resolveNotificationNavigationTarget({
    kind: "client_reschedule_requested",
    appointment_id: "appt-3",
    client_id: "client-3", // mesmo com client_id presente, este kind nunca usa a ficha da cliente.
  });
  assert.deepEqual(target, { kind: "appointment", appointmentId: "appt-3" });
});

test("qualquer outro kind sem appointment_id: null (sem link quebrado)", () => {
  const target = resolveNotificationNavigationTarget({
    kind: "new_booking",
    appointment_id: null,
    client_id: null,
  });
  assert.equal(target, null);
});

test("nunca inclui telefone ou texto de mensagem no resultado — só ids", () => {
  const target = resolveNotificationNavigationTarget({
    kind: "unanswered_message",
    appointment_id: "appt-4",
    client_id: "client-4",
  });
  const keys = target ? Object.keys(target) : [];
  assert.deepEqual(keys.sort(), ["clientId", "kind"]);
});
