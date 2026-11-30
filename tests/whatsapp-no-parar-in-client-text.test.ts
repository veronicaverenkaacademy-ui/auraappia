// FASE WA-3, tarefa 4: decisão da dona — a palavra "PARAR" NUNCA aparece em
// texto que chega a clientes (só na Política de Privacidade). Auditoria
// desta fase (ver relatório) confirmou que HOJE nenhum texto enviado à
// cliente contém "PARAR": os templates dos lembretes (templates.ts) não
// mencionam, as respostas de ack de botão (central-reply-ack.server.ts)
// não mencionam, e não existe nenhuma resposta automática a texto livre
// nem confirmação de opt-out enviada à cliente (confirmado lendo
// blockAndNotifyStopRequest/blockPhoneForStopRequest — nenhum dos dois
// chama nenhum sender). Esta guarda FIXA isso: falha se "PARAR" aparecer
// de novo em qualquer um dos arquivos que montam o TEXTO que vai pro
// WhatsApp da cliente. Os arquivos que só DETECTAM um "PARAR" recebido
// (looksLikeStopRequest em central-webhook-parser.ts) ficam de fora de
// propósito — detectar a palavra recebida não é a mesma coisa que
// enviá-la.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const CLIENT_FACING_TEXT_FILES = [
  "src/lib/whatsapp/templates.ts",
  "src/lib/whatsapp/central-reply-ack.server.ts",
];

test("nenhum arquivo que monta texto de WhatsApp pra cliente contém a palavra PARAR", () => {
  for (const file of CLIENT_FACING_TEXT_FILES) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /PARAR/, `${file} contém "PARAR" — nunca deve chegar a uma cliente`);
  }
});

test("blockAndNotifyStopRequest/blockPhoneForStopRequest nunca enviam nenhuma mensagem de volta à cliente (nem com, nem sem PARAR)", () => {
  // Confirma estruturalmente o achado da auditoria: nenhuma das duas
  // funções que tratam um PARAR recebido chama sendMessage/sendText/um
  // sender — só bloqueiam e avisam o sino (interno). Se algum dia alguém
  // adicionar um envio aqui, este teste pára de passar e força revisão
  // deliberada (inclusive da regra de não ter "PARAR" no texto).
  const src = readFileSync("src/lib/whatsapp/central-webhook-handler.server.ts", "utf8");
  const start = src.indexOf("async function blockAndNotifyStopRequest");
  const end = src.indexOf("const MAX_AMBIGUOUS_STOP_REQUEST_CANDIDATES");
  assert.ok(start >= 0 && end > start, "não encontrei o corpo de blockAndNotifyStopRequest");
  const body = src.slice(start, end);
  assert.doesNotMatch(body, /sendMessage|sendText|sendReplyAck|WhatsAppMessageService/);
});
