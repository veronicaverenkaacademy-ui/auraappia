// FASE SEG-FIX-2 (S6-01) — guarda estática de upsertClient (src/lib/clients.ts)
// item 3(a). Não dá pra testar o comportamento de verdade com node:test sem
// bundler: clients.ts importa o cliente real do Supabase via alias "@/..."
// (mesma limitação documentada em client-link.server.ts/verify-client-otp.
// server.ts, que por isso só usam imports relativos — clients.ts não é um
// *.server.ts e continua usando o cliente do navegador de propósito, então
// não dá pra reescrever esse import sem mudar o arquivo além do pedido
// nesta fase). Por isso este teste confirma, no texto-fonte, que a lógica
// nova está ligada do jeito certo — o comportamento do CONSTRAINT em si
// (23505 disparando de verdade com esse nome de índice) já foi provado
// contra o banco real na suíte SQL (supabase/tests/seg_fix2_clients_phone.sql).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/lib/clients.ts", import.meta.url), "utf8");

test("GUARDA: upsertClient captura especificamente 23505 do índice clients_owner_phone_canonical_unique_idx", () => {
  const start = src.indexOf("export async function upsertClient");
  const end = src.indexOf("\n}\n", start) + 2;
  const body = src.slice(start, end);
  assert.match(body, /error\.code === "23505"/);
  assert.match(body, /error\.message\.includes\(PHONE_UNIQUE_INDEX\)/);
  assert.match(src, /PHONE_UNIQUE_INDEX\s*=\s*"clients_owner_phone_canonical_unique_idx"/);
});

test("GUARDA: a mensagem amigável segue exatamente o texto pedido (com e sem nome encontrado)", () => {
  assert.match(
    src,
    /Já existe uma cliente com este telefone neste estúdio: \$\{name\}\. Abra o cadastro dela\./,
  );
  assert.match(
    src,
    /Já existe uma cliente com este telefone neste estúdio\. Abra o cadastro dela\./,
  );
});

test("GUARDA: qualquer outro código de erro (ou 23505 de outro índice) continua sendo relançado tal como está, sem virar a mensagem de telefone", () => {
  const start = src.indexOf("export async function upsertClient");
  const end = src.indexOf("\n}\n", start) + 2;
  const body = src.slice(start, end);
  assert.match(body, /\n\s*throw error;\s*\n\s*\}\s*\n\s*return data as Client;/);
});

test("GUARDA: a busca pelo nome da cliente conflitante é escopada por phone_canonical (não por igualdade crua de phone) e nunca envia o telefone pra fora da função", () => {
  const start = src.indexOf("async function findConflictingClientName");
  const end = src.indexOf("\n}\n", start) + 2;
  const body = src.slice(start, end);
  assert.match(body, /canonicalPhoneBR\(phone\)/);
  assert.match(body, /\.eq\("phone_canonical",\s*canonical\)/);
  assert.doesNotMatch(body, /\.eq\("phone",/);
});
