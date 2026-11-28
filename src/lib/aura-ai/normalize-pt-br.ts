// FASE IA-3 (item 3) — rede de segurança DETERMINÍSTICA pros bugs de formatação de número que a
// rodada 2 do Laboratório encontrou ("124.5 dias" com ponto decimal, "R$ 1130" sem separador de
// milhar), aplicada DEPOIS da IA responder — mesmo que a regra 17 do system-prompt (ver
// system-prompt.ts) não seja seguida à risca, o texto final que a dona lê já sai formatado certo.
//
// Função pura (string -> string), sem efeito colateral, pensada pra ser fácil de testar isolada —
// mesma filosofia de restoreClientNames/checkCitedNumbers já usada nesta pasta.
//
// Escopo deliberadamente ESTREITO (ver testes em tests/aura-ai-normalize-pt-br.test.ts): só toca
// números em 2 contextos bem delimitados —
//   (a) "<dígitos>.<1-2 dígitos>" IMEDIATAMENTE seguido de " dias" ou "%" (decimal com ponto -> vírgula)
//   (b) qualquer número depois de "R$ " (decimal com ponto -> vírgula; e separador de milhar ausente
//       no inteiro -> inserido)
// Nunca toca: ids de métrica (ex. "(vanishing_clients)"), SHAs de git, URLs, datas ("23/11",
// "2026-11-23"), números já no formato pt-BR correto (ex. "R$ 4.900", "33,06%") e qualquer número
// dentro de um trecho delimitado por crases (`código inline`) — ver splitByInlineCode abaixo.
//
// COBERTO (casos literais pedidos nesta fase): "R$ 1130" -> "R$ 1.130"; "124.5 dias" -> "124,5 dias";
// "107.25 dias" -> "107,25 dias"; "R$ 4.900" inalterado; "33,06%" inalterado; "(vanishing_clients)"
// inalterado; "2026-11-23" inalterado.
//
// FASE IA-11 (item 4) — acrescenta (c): "R$ <dígitos>,<1 dígito>" (vírgula + EXATAMENTE 1 casa
// decimal, sem outro dígito colado logo depois) completa o zero que falta ("R$ 123,8" -> "R$
// 123,80"; "R$ 4,5" -> "R$ 4,50") — nunca toca "R$ 1.800"/"R$ 5.370" (sem vírgula nenhuma) nem "R$
// 123,62" (já tem as 2 casas).
//
// FASE IA-12 (item 2) — acrescenta (d): "R$ <número>" com MAIS de 2 casas decimais (vírgula OU ponto
// como separador decimal, nunca confundido com separador de milhar — ver parseLongDecimalMoneyToken)
// arredonda pro centavo mais próximo ANTES de tudo ("R$ 167,2972972972973" -> "R$ 167,30"; "R$
// 193,86363636363637" -> "R$ 193,86"; "R$ 1.234,5678" -> "R$ 1.234,57"; "R$ 123.6176" -> "R$ 123,62")
// — nunca toca um número já com 1-2 casas (continua coberto por (b)/(c)) nem um inteiro com separador
// de milhar ("R$ 1.800", "R$ 5.370").
//
// NÃO COBERTO (limitação conhecida, documentada no relatório desta fase): um número no MILHAR com
// ponto decimal e SEM prefixo "R$" (ex. um dia-contagem hipotético "1234.5 dias") só tem o ponto
// decimal trocado por vírgula ("1234,5 dias") — não recebe separador de milhar no inteiro, porque a
// regra (a) não faz agrupamento, só troca o separador decimal; isso nunca ocorreu nos exemplos reais
// do Laboratório (contagens de dias não chegam a 4 dígitos) mas é um caso que o pós-processador não
// cobre. Também não cobre números em pt-BR mal formados que já vieram da IA com vírgula onde devia
// ser ponto (ex. uma data escrita errado) — a função nunca reescreve algo que já tenha vírgula.

/** Divide o texto em trechos alternados fora/dentro de crase (`código`) — índices ÍMPARES são os
 * trechos entre crases (nunca tocados); índices PARES são texto normal (onde a normalização roda). */
function splitByInlineCode(text: string): string[] {
  return text.split(/(`[^`]*`)/g);
}

function fixDecimalBeforeDiasOrPercent(text: string): string {
  return text.replace(/(\d+)\.(\d{1,2})(?=\s*(?:dias|%))/g, "$1,$2");
}

function fixDecimalAfterCurrency(text: string): string {
  return text.replace(/(R\$\s*\d+)\.(\d{1,2})\b/g, "$1,$2");
}

// FASE IA-11 (item 4) — rodada 10: a IA às vezes escreve dinheiro com só 1 casa decimal ("R$ 123,8",
// "R$ 4,5") — produção não corrige isso hoje (só o chat aplicava normalizePtBrNumbers; askCouncil
// nunca aplicava — ver wiring abaixo). Completa o zero só quando o formato é EXATAMENTE
// "vírgula + 1 dígito" sem nenhum outro dígito colado logo depois — "(?!\d)" garante isso, então
// "R$ 123,62" (2 casas) e "R$ 123,8" seguido de mais um dígito nunca batem aqui. O grupo do inteiro
// aceita dígitos E pontos ("[\d.]*\d") pra já cobrir um valor que também tenha separador de milhar
// (ex. "R$ 1.234,5" -> "R$ 1.234,50"), embora os casos reais da fase sejam números pequenos.
function completeCentZero(text: string): string {
  return text.replace(
    /(R\$\s*[\d.]*\d),(\d)(?!\d)/g,
    (_match, intPart: string, cent: string) => `${intPart},${cent}0`,
  );
}

function insertThousandsSeparators(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function addThousandsSeparatorToCurrency(text: string): string {
  return text.replace(
    /(R\$\s*)(\d{4,})\b/g,
    (_match, prefix: string, digits: string) => `${prefix}${insertThousandsSeparators(digits)}`,
  );
}

// FASE IA-12 (item 2) — rodada 11: o motor entrega valores como perClient (ticket médio) com a
// precisão bruta de uma divisão de ponto flutuante (ex.: 167.2972972972973) — sem nenhum tratamento
// aqui, a IA via esse número literal no bloco de métricas e tentava obedecer a regra 24 ("centavos
// EXATOS") escrevendo-o inteiro, ou vazava o próprio raciocínio de arredondamento pro texto (ver
// strip-reasoning-leak.ts). Esta função intercepta qualquer "R$ <número>" com MAIS de 2 casas
// decimais (vírgula OU ponto como separador decimal — nunca confundido com separador de milhar, ver
// parseLongDecimalMoneyToken abaixo) e arredonda pro centavo mais próximo ANTES de qualquer outro
// passo, devolvendo o valor já no formato pt-BR final (milhar incluído).
//
// Deliberadamente NÃO usa Number()/toFixed() (sujeito a erro de ponto flutuante bem no limite do
// arredondamento, ex. 1.005.toFixed(2) === "1.00" em JS) — a parte inteira e os centavos são
// calculados inteiramente em dígitos de string + BigInt (pra não perder precisão em valores grandes
// e pra arredondar "meio pra cima" de forma determinística, olhando só o 3º dígito decimal).
function roundToCentsFromDigits(
  integerDigits: string,
  decimalDigits: string,
): { integerDigits: string; cents: string } {
  const first2 = decimalDigits.slice(0, 2).padEnd(2, "0");
  const roundUp = decimalDigits.charAt(2) >= "5";
  let centsNum = Number(first2);
  let integerBig = BigInt(integerDigits === "" ? "0" : integerDigits);
  if (roundUp) centsNum += 1;
  let cents: string;
  if (centsNum >= 100) {
    integerBig += 1n;
    cents = "00";
  } else {
    cents = String(centsNum).padStart(2, "0");
  }
  return { integerDigits: integerBig.toString(), cents };
}

/** Decide se "raw" (o número cru depois de "R$ ", ex. "167,2972972972973" ou "1.234,5678" ou
 * "123.6176") tem um separador DECIMAL com mais de 2 dígitos — e se tiver, devolve as partes já
 * separadas (dígitos do inteiro sem separador de milhar + dígitos decimais crus). Devolve null
 * quando não há decimal de mais de 2 casas pra arredondar (número inteiro, só milhar, ou já com 1-2
 * casas — esses casos continuam cobertos pelas outras funções desta pasta, sem duplicar lógica). */
function parseLongDecimalMoneyToken(
  raw: string,
): { integerDigits: string; decimalDigits: string } | null {
  const commaIdx = raw.lastIndexOf(",");
  let integerPart: string;
  let decimalPart: string;
  if (commaIdx !== -1) {
    // vírgula presente -> é SEMPRE o separador decimal (pt-BR); qualquer ponto antes dela é milhar.
    integerPart = raw.slice(0, commaIdx).replace(/\./g, "");
    decimalPart = raw.slice(commaIdx + 1);
  } else {
    const dotIdx = raw.lastIndexOf(".");
    if (dotIdx === -1) return null; // inteiro puro, sem separador nenhum — nada a arredondar aqui.
    const trailing = raw.slice(dotIdx + 1);
    if (trailing.length === 3) return null; // ambíguo com separador de milhar — fora do escopo desta função (ver addThousandsSeparatorToCurrency).
    integerPart = raw.slice(0, dotIdx).replace(/\./g, "");
    decimalPart = trailing;
  }
  if (decimalPart.length <= 2) return null; // 1-2 casas já cobertas por fixDecimalAfterCurrency/completeCentZero.
  if (!/^\d*$/.test(integerPart) || !/^\d+$/.test(decimalPart)) return null;
  return { integerDigits: integerPart, decimalDigits: decimalPart };
}

function roundLongDecimalMoney(text: string): string {
  return text.replace(/(R\$\s*)([\d.,]*\d)/g, (match, prefix: string, raw: string) => {
    const parsed = parseLongDecimalMoneyToken(raw);
    if (!parsed) return match;
    const { integerDigits, cents } = roundToCentsFromDigits(
      parsed.integerDigits,
      parsed.decimalDigits,
    );
    return `${prefix}${insertThousandsSeparators(integerDigits)},${cents}`;
  });
}

function normalizeSegment(text: string): string {
  let result = roundLongDecimalMoney(text);
  result = fixDecimalBeforeDiasOrPercent(result);
  result = fixDecimalAfterCurrency(result);
  result = completeCentZero(result);
  result = addThousandsSeparatorToCurrency(result);
  return result;
}

/** Ver comentário do arquivo — nunca toca trechos entre crases (`código`). */
export function normalizePtBrNumbers(text: string): string {
  return splitByInlineCode(text)
    .map((part, i) => (i % 2 === 1 ? part : normalizeSegment(part)))
    .join("");
}
