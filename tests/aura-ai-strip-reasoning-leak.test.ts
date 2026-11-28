// FASE IA-12 (item 3) — testes de stripReasoningLeak/hasReasoningLeakMarker: o caso real da rodada
// 11 (raciocínio vazando pro texto da resposta), texto normal inalterado, e o marcador no meio de uma
// frase comum (minúsculo) não disparando.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  stripReasoningLeak,
  hasReasoningLeakMarker,
} from "../src/lib/aura-ai/strip-reasoning-leak.ts";
import { normalizePtBrNumbers } from "../src/lib/aura-ai/normalize-pt-br.ts";

const REAL_LEAK_TEXT =
  "O ticket médio por cliente do mês atual é R$ 167,2972972972973? Preciso arredondar pelo formato " +
  "pt-BR com centavos exatos do bloco, então o valor exato é perClient = 167,2972972972973 — porém " +
  "o bloco traz esse número com muitas casas decimais, e a regra pede centavos exatos, então vou " +
  "usar R$ 167,30... Hmm, para não contrariar a regra de não arredondar... Resposta final: No mês " +
  "atual, o ticket médio por cliente é de R$ 167,2972972972973 (ticket_current_month)... R$ " +
  "193,86363636363637 (ticket_previous_month).";

test("stripReasoningLeak: caso real da rodada 11 — mantém só o texto depois de 'Resposta final:' (depois de normalizePtBrNumbers, os dois valores arredondados)", () => {
  const stripped = stripReasoningLeak(REAL_LEAK_TEXT);
  const final = normalizePtBrNumbers(stripped);
  assert.equal(
    final,
    "No mês atual, o ticket médio por cliente é de R$ 167,30 (ticket_current_month)... R$ 193,86 (ticket_previous_month).",
  );
});

test("stripReasoningLeak: texto normal (sem o marcador) permanece inalterado", () => {
  const normal = "No mês atual, o ticket médio por cliente é de R$ 167,30 (ticket_current_month).";
  assert.equal(stripReasoningLeak(normal), normal);
});

test("stripReasoningLeak: marcador no MEIO de uma frase comum (minúsculo, não é início de frase) não dispara", () => {
  const midSentence =
    "Depois de pensar bastante, chegamos à resposta final: recuperar clientes inativos esta semana.";
  assert.equal(stripReasoningLeak(midSentence), midSentence);
});

test("stripReasoningLeak: '**Resposta final:**' (negrito fechado depois dos dois-pontos) também dispara", () => {
  assert.equal(
    stripReasoningLeak("Algum raciocínio solto. **Resposta final:** O texto de verdade."),
    "O texto de verdade.",
  );
});

test("stripReasoningLeak: '**Resposta final**:' (negrito fechado antes dos dois-pontos) também dispara", () => {
  assert.equal(
    stripReasoningLeak("Algum raciocínio solto. **Resposta final**: O texto de verdade."),
    "O texto de verdade.",
  );
});

test("stripReasoningLeak: texto vazio ou sem nenhuma relação com o marcador nunca quebra", () => {
  assert.equal(stripReasoningLeak(""), "");
  assert.equal(stripReasoningLeak("Tudo normal por aqui."), "Tudo normal por aqui.");
});

test("hasReasoningLeakMarker: true só quando o marcador 'Resposta final:' (maiúsculo) está presente", () => {
  assert.equal(hasReasoningLeakMarker(REAL_LEAK_TEXT), true);
  assert.equal(hasReasoningLeakMarker("Tudo normal por aqui."), false);
  assert.equal(
    hasReasoningLeakMarker("Depois de pensar, chegamos à resposta final: um bom plano."),
    false,
  );
});
