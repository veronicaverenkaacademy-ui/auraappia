// FASE SEG-FIX-2 (S6-01) — testes de canonicalPhoneBR (src/lib/phone.ts), com
// exatamente os vetores de teste pedidos nesta fase, e guarda de que
// normalizePhoneBR/isValidPhoneBR continuam com o comportamento ATUAL
// (snapshot) — nenhuma das duas foi alterada por esta fase, canonicalPhoneBR
// é uma função NOVA, só adicionada ao lado. Os mesmos vetores rodam contra a
// função SQL public.normalize_phone_br em tests/phone-canonical-sql-parity.sql
// (BEGIN...ROLLBACK no banco real) — qualquer mudança aqui precisa ser
// espelhada lá.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalPhoneBR, normalizePhoneBR, isValidPhoneBR } from "../src/lib/phone.ts";

// Vetores EXATOS pedidos na FASE SEG-FIX-2 — mantidos numa lista exportável
// (não só dentro dos testes) pra servir de fonte única também pro relatório/
// suíte de paridade, se algum dia for automatizada via script em vez de SQL
// colado à mão.
export const CANONICAL_PHONE_VECTORS: Array<[string, string]> = [
  ["(11) 98765-4321", "+5511987654321"],
  ["11987654321", "+5511987654321"],
  ["+55 11 98765-4321", "+5511987654321"],
  ["5511987654321", "+5511987654321"],
  ["1187654321", "+5511987654321"],
  ["011987654321", "+5511987654321"],
  ["(11) 3265-4321", "+551132654321"],
  ["  ", ""],
  ["", ""],
  ["+1 415 555 0100", "+14155550100"],
  ["abc", ""],
  ["98765-4321", "+987654321"],
];

for (const [input, expected] of CANONICAL_PHONE_VECTORS) {
  test(`canonicalPhoneBR(${JSON.stringify(input)}) === ${JSON.stringify(expected)}`, () => {
    assert.equal(canonicalPhoneBR(input), expected);
  });
}

test("canonicalPhoneBR: 8/9 dígitos (sem DDD) nunca é igual a um canônico COM DDD", () => {
  const semDdd = canonicalPhoneBR("98765-4321");
  for (const [, expected] of CANONICAL_PHONE_VECTORS) {
    if (expected === "" || expected === semDdd) continue;
    assert.notEqual(semDdd, expected);
  }
});

test("canonicalPhoneBR: fixo (2-5) e celular (6-9) do mesmo DDD nunca colidem", () => {
  const celular = canonicalPhoneBR("1187654321");
  const fixo = canonicalPhoneBR("(11) 3265-4321");
  assert.notEqual(celular, fixo);
});

test("canonicalPhoneBR: internacional não-BR (+1…) nunca colide com nenhum canônico BR", () => {
  const internacional = canonicalPhoneBR("+1 415 555 0100");
  for (const [, expected] of CANONICAL_PHONE_VECTORS) {
    if (expected === "" || expected === internacional) continue;
    assert.notEqual(internacional, expected);
  }
});

test("canonicalPhoneBR: idempotente — rodar duas vezes dá o mesmo resultado, pros 3 formatos BR/fixo/internacional", () => {
  for (const input of ["11987654321", "(11) 3265-4321", "+1 415 555 0100", "98765-4321"]) {
    const once = canonicalPhoneBR(input);
    assert.equal(canonicalPhoneBR(once), once);
  }
});

test("canonicalPhoneBR: nunca lança erro, mesmo com entradas degeneradas", () => {
  for (const input of ["", "   ", "abc", "+", "----", "0000000000000000"]) {
    assert.doesNotThrow(() => canonicalPhoneBR(input));
  }
});

// ===================== GUARDA: normalizePhoneBR/isValidPhoneBR intocadas =====================
// Snapshot do comportamento ATUAL (antes desta fase) — nenhuma destas duas
// funções foi tocada; canonicalPhoneBR é aditiva. Se um destes testes
// falhar, normalizePhoneBR/isValidPhoneBR mudaram e isso violaria a regra
// explícita desta fase ("NÃO MUDE O COMPORTAMENTO dele nem seus testes").

test("GUARDA: normalizePhoneBR continua SEM tratar o 9º dígito (comportamento antigo preservado)", () => {
  // Formato antigo (10 dígitos, sem o 9) é devolvido tal como está — é
  // exatamente essa limitação que canonicalPhoneBR resolve, numa função
  // separada, sem tocar aqui.
  assert.equal(normalizePhoneBR("1187654321"), "+551187654321");
  assert.notEqual(normalizePhoneBR("1187654321"), canonicalPhoneBR("1187654321"));
});

test("GUARDA: normalizePhoneBR continua com os mesmos casos básicos de sempre", () => {
  assert.equal(normalizePhoneBR("(11) 98765-4321"), "+5511987654321");
  assert.equal(normalizePhoneBR("11987654321"), "+5511987654321");
  assert.equal(normalizePhoneBR(""), "");
  assert.equal(normalizePhoneBR("abc"), "");
});

test("GUARDA: isValidPhoneBR continua com o mesmo critério de sempre (>=10 dígitos sem o país)", () => {
  assert.equal(isValidPhoneBR("11987654321"), true);
  assert.equal(isValidPhoneBR("987654321"), false);
  assert.equal(isValidPhoneBR(""), false);
});
