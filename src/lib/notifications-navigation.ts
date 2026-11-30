// FASE WA-3: decide pra onde um aviso do sino deve navegar ao ser tocado —
// lógica PURA (sem I/O, sem import com alias "@/"), testável direto por
// `node --test`. Separada de notifications.functions.ts (createServerFn +
// import com alias, resolvido só pelo bundler) e de avisos.tsx (JSX) pelo
// mesmo motivo documentado em central-reminder-skip-reason.ts.
export type NotificationNavigationTarget =
  { kind: "client"; clientId: string } | { kind: "appointment"; appointmentId: string } | null;

export type NotificationForNavigation = {
  kind: string;
  appointment_id: string | null;
  client_id: string | null;
};

/**
 * "mensagem sem resposta" (texto livre pelo WhatsApp central, kind
 * 'unanswered_message') nunca é sobre um agendamento específico — abre
 * direto a ficha da cliente quando o telefone casou com uma cliente DESTE
 * estúdio (client_id já resolvido no servidor via appointment_id ->
 * appointments.client_id, nunca aceito do cliente). Sem casamento, `null`
 * — nunca um link quebrado (em especial nunca /whatsapp, que saiu do app
 * na FASE LIMPEZA-1). Os demais tipos de aviso continuam indo pro
 * agendamento ligado, como já era antes desta fase (FASE J).
 */
export function resolveNotificationNavigationTarget(
  n: NotificationForNavigation,
): NotificationNavigationTarget {
  if (n.kind === "unanswered_message") {
    return n.client_id ? { kind: "client", clientId: n.client_id } : null;
  }
  return n.appointment_id ? { kind: "appointment", appointmentId: n.appointment_id } : null;
}
