/**
 * Normaliza um telefone brasileiro para E.164 (+55DDDNUMERO) — formato exigido por
 * integrações de WhatsApp Business API. Mesma lógica que já existia isolada em
 * auth.tsx (usada só pro envio de OTP), agora centralizada e aplicada em todo lugar
 * onde um telefone é gravado no banco.
 */
export function normalizePhoneBR(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  const withCountry = digits.startsWith("55") ? digits : `55${digits}`;
  return `+${withCountry}`;
}

/** DDD (2) + número (8 ou 9 dígitos) = pelo menos 10 dígitos, sem contar o código do país. */
export function isValidPhoneBR(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  const withoutCountry = digits.startsWith("55") ? digits.slice(2) : digits;
  return withoutCountry.length >= 10;
}

// FASE SEG-FIX-2 (S6-01) — forma CANÔNICA de um telefone, usada só pra decidir
// duplicidade de cliente (clients.phone_canonical, índice único por
// owner_id) e pra buscar uma cliente pelo telefone em vez de comparar a
// string crua. NÃO SUBSTITUI normalizePhoneBR (que continua gravando o
// telefone exatamente como grava hoje, pro WhatsApp/OTP) — é uma função
// NOVA, adicionada ao lado, com um objetivo mais estreito: duas strings que
// representam o MESMO número de telefone (variação de formatação, com ou
// sem o 9º dígito, com ou sem zero à esquerda, com ou sem +55) têm que virar
// o mesmo canônico.
//
// Espelha EXATAMENTE public.normalize_phone_br (SQL) — ver a migration
// SEG-FIX-2 e o teste de paridade (tests/phone-canonical-parity.test.ts) que
// roda os dois lados com os mesmos vetores e compara.
//
// Regras (nesta ordem):
//  1. Extrai só os dígitos (remove espaços, parênteses, hífen, "+" etc).
//  2. Sem nenhum dígito → "" (nunca lança erro).
//  3. Remove zeros à esquerda (ex.: "0 15 11 98765-4321" vira
//     "1511987654321" antes do passo 4 — formato de discagem interurbana
//     com "0" + DDD). NÃO tenta remover código de operadora (ex. "041") —
//     ambíguo demais pra ser seguro sem mais contexto; fica de fora de
//     propósito.
//  4. Se, depois do passo 3, os dígitos começarem com "55" E o que resta
//     depois de tirar esse "55" tiver exatamente 10 ou 11 dígitos, tira o
//     "55" (código do país) — o número BR já estava com ele.
//  5. Com exatamente 10 dígitos restantes (DDD + 8): se o 1º dígito do
//     número (depois do DDD) for 6/7/8/9, é celular no formato antigo (sem
//     o 9º dígito) — insere o "9", virando 11 dígitos. Se for 2-5, é fixo —
//     mantém 10 dígitos (fixo e celular nunca colidem). Outros dígitos
//     iniciais (0/1, que não ocorrem de verdade em DDD+número válido) não
//     são alterados, só pra nunca inventar um número que não foi digitado.
//  6. Com exatamente 11 dígitos restantes, mantém como está (já é DDD + 9
//     dígitos).
//  7. Se os passos 4-6 resultaram num número BR válido (10 ou 11 dígitos),
//     o canônico é "+55" + esses dígitos.
//  8. Em qualquer outro caso (não é BR reconhecível: comprimento diferente
//     de 10/11 mesmo sem o 55, ou um número internacional como "+1…") o
//     canônico é "+" + os dígitos tal como estão — sem inventar DDD nem
//     country code. Isso cobre tanto números internacionais (ex.:
//     "+1 415 555 0100" → "+14155550100") quanto comprimentos estranhos/
//     números sem DDD (ex.: "98765-4321", 9 dígitos → "+987654321" — nunca
//     igual a um canônico BR de 11 dígitos, de propósito).
export function canonicalPhoneBR(raw: string): string {
  const hadPlus = raw.trim().startsWith("+");
  let digits = raw.replace(/\D/g, "");
  if (!digits) return "";

  digits = digits.replace(/^0+/, "");
  if (!digits) return "";

  let isBR = false;
  if (digits.startsWith("55")) {
    const rest = digits.slice(2);
    if (rest.length === 10 || rest.length === 11) {
      digits = rest;
      isBR = true;
    }
  }
  // O fallback "10/11 dígitos sem +55 já é BR direto" só vale pra quem NÃO
  // digitou "+" — um "+" na entrada já é o sinal explícito de "isto tem um
  // código de país", e sem ele começar com "55" não dá pra presumir BR (ex.:
  // "+1 415 555 0100" tem 11 dígitos, mas é americano, não um BR sem o 55).
  if (!isBR && !hadPlus && (digits.length === 10 || digits.length === 11)) {
    isBR = true;
  }

  if (!isBR) {
    return `+${digits}`;
  }

  if (digits.length === 10) {
    const ddd = digits.slice(0, 2);
    const number = digits.slice(2);
    const firstDigit = number[0];
    if (firstDigit >= "6" && firstDigit <= "9") {
      digits = `${ddd}9${number}`;
    }
  }

  return `+55${digits}`;
}
