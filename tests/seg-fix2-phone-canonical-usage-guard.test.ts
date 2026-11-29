// FASE SEG-FIX-2 (item 5) — guarda estática: nenhum ponto que decide
// duplicidade/identidade de cliente por telefone compara `clients.phone` por
// igualdade crua de string — todos usam `phone_canonical` (coluna gerada por
// public.normalize_phone_br). Varre os arquivos que a investigação desta
// fase confirmou serem os únicos pontos de decisão por telefone em
// `clients` (client-link.server.ts, verify-client-otp.server.ts,
// clients.ts) — booking.functions.ts e claim-professional-role.server.ts
// foram lidos e confirmados como NÃO fazendo busca por telefone (só por id/
// user_id/owner_id); src/lib/whatsapp/* usa seu próprio sistema de
// variantes (phoneVariantsForLookup) pra achar o CLIENTE DE UMA MENSAGEM
// recebida — um problema diferente (roteamento de mensagem, tolerante a
// variantes de propósito), não duplicidade de cadastro, e está
// deliberadamente fora do escopo desta fase.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

// Reconhece qualquer `.eq("phone", ...)` cru (não "phone_canonical") — a
// regra é simplesmente que a string literal "phone" nunca apareça como
// argumento de .eq()/.is() nestes arquivos fora de dentro da palavra
// "phone_canonical" ou referências a outra tabela (client_otp_codes, que
// não tem phone_canonical e não é sobre duplicidade de CLIENTE — é a tabela
// de códigos de login, mantida como estava, de propósito, fora do escopo).
const RAW_PHONE_EQ_RE = /\.eq\(\s*"phone"\s*,/;

test("GUARDA: client-link.server.ts nunca mais compara clients.phone por igualdade crua — só phone_canonical", () => {
  const src = read("../src/lib/client-link.server.ts");
  assert.doesNotMatch(src, RAW_PHONE_EQ_RE);
  assert.match(src, /\.eq\("phone_canonical",\s*canonicalPhone\)/);
  // confirma que a função nova é importada e usada
  assert.match(src, /import\s*\{\s*canonicalPhoneBR\s*\}\s*from\s*"\.\/phone\.ts"/);
});

test("GUARDA: verify-client-otp.server.ts compara o cross-owner lookup em clients por phone_canonical, não por phone cru", () => {
  const src = read("../src/lib/verify-client-otp.server.ts");
  // A tabela client_otp_codes (código de login, fora do escopo desta fase)
  // continua comparando por `phone` cru de propósito — isolamos a checagem
  // só no bloco que consulta `clients`.
  const clientsQueryStart = src.indexOf('.from("clients")');
  assert.ok(clientsQueryStart > -1, "deveria ter uma consulta a clients");
  const clientsQueryBlock = src.slice(clientsQueryStart, clientsQueryStart + 300);
  assert.doesNotMatch(clientsQueryBlock, RAW_PHONE_EQ_RE);
  assert.match(clientsQueryBlock, /\.eq\("phone_canonical",\s*canonicalPhone\)/);
});

test("GUARDA: clients.ts (findConflictingClientName) busca por phone_canonical, nunca por phone cru", () => {
  const src = read("../src/lib/clients.ts");
  assert.doesNotMatch(src, RAW_PHONE_EQ_RE);
  assert.match(src, /\.eq\("phone_canonical",\s*canonical\)/);
});

test("GUARDA: booking.functions.ts e claim-professional-role.server.ts continuam sem nenhuma busca em clients por telefone (confirmado na investigação prévia desta fase)", () => {
  for (const path of [
    "../src/lib/booking.functions.ts",
    "../src/lib/claim-professional-role.server.ts",
  ]) {
    const src = read(path);
    assert.doesNotMatch(src, RAW_PHONE_EQ_RE);
    assert.doesNotMatch(src, /\.eq\("phone_canonical"/);
  }
});
