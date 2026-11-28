// FASE IA-3 (item 5.c) — testes de normalizePtBrNumbers: exatamente os exemplos literais pedidos
// nesta fase, mais os casos que a função deliberadamente NÃO deve tocar (ver comentário do arquivo
// normalize-pt-br.ts para a lista completa de cobertura/limitação).
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePtBrNumbers } from "../src/lib/aura-ai/normalize-pt-br.ts";

test("normalizePtBrNumbers: 'R$ 1130' -> 'R$ 1.130' (insere separador de milhar)", () => {
  assert.equal(
    normalizePtBrNumbers("Faturou R$ 1130 essa semana."),
    "Faturou R$ 1.130 essa semana.",
  );
});

test("normalizePtBrNumbers: '124.5 dias' -> '124,5 dias' (ponto decimal -> vírgula)", () => {
  assert.equal(
    normalizePtBrNumbers("Ela está 124.5 dias sem voltar."),
    "Ela está 124,5 dias sem voltar.",
  );
});

test("normalizePtBrNumbers: '107.25 dias' -> '107,25 dias'", () => {
  assert.equal(normalizePtBrNumbers("Faltam 107.25 dias."), "Faltam 107,25 dias.");
});

test("normalizePtBrNumbers: 'R$ 4.900' permanece inalterado (já é separador de milhar, não decimal)", () => {
  assert.equal(normalizePtBrNumbers("O mês somou R$ 4.900."), "O mês somou R$ 4.900.");
});

test("normalizePtBrNumbers: '33,06%' permanece inalterado (já está em pt-BR)", () => {
  assert.equal(normalizePtBrNumbers("Ocupação de 33,06% hoje."), "Ocupação de 33,06% hoje.");
});

test("normalizePtBrNumbers: '(vanishing_clients)' permanece inalterado (id de métrica)", () => {
  assert.equal(
    normalizePtBrNumbers("3 clientes sumindo (vanishing_clients)."),
    "3 clientes sumindo (vanishing_clients).",
  );
});

test("normalizePtBrNumbers: '2026-11-23' permanece inalterado (data ISO)", () => {
  assert.equal(normalizePtBrNumbers("Hoje é 2026-11-23."), "Hoje é 2026-11-23.");
});

test("normalizePtBrNumbers: '23/11' (data dd/mm) permanece inalterado", () => {
  assert.equal(
    normalizePtBrNumbers("Atendimento marcado pra 23/11."),
    "Atendimento marcado pra 23/11.",
  );
});

test("normalizePtBrNumbers: número dentro de crase (código inline) nunca é tocado", () => {
  assert.equal(
    normalizePtBrNumbers("Use `R$ 1130` como exemplo de entrada bruta, 124.5 dias também."),
    "Use `R$ 1130` como exemplo de entrada bruta, 124,5 dias também.",
  );
});

test("normalizePtBrNumbers: SHA de git (hex longo) permanece inalterado", () => {
  const sha = "4014890d4453d50dc0fbe6de765b6bae215d800b";
  assert.equal(normalizePtBrNumbers(`commit ${sha}`), `commit ${sha}`);
});

test("normalizePtBrNumbers: 'R$ 1130,50' recebe separador de milhar mas mantém a vírgula decimal", () => {
  assert.equal(normalizePtBrNumbers("Total: R$ 1130,50."), "Total: R$ 1.130,50.");
});

test("normalizePtBrNumbers: '33.1%' (ponto antes de %) -> '33,1%'", () => {
  assert.equal(normalizePtBrNumbers("Cresceu 33.1% no mês."), "Cresceu 33,1% no mês.");
});

test("normalizePtBrNumbers: número de 3 dígitos com R$ não ganha separador (não precisa)", () => {
  assert.equal(normalizePtBrNumbers("Custou R$ 120."), "Custou R$ 120.");
});

test("normalizePtBrNumbers: texto sem nenhum número relevante não é alterado", () => {
  const text = "Tudo tranquilo por aqui, sem números pra ajustar.";
  assert.equal(normalizePtBrNumbers(text), text);
});

// FASE IA-11 (item 4) — rodada 10: a IA escreveu "R$ 123,6" e "R$ 123,8" (só 1 casa decimal) no
// Conselho — completa o zero que falta, nunca mexe em valores que já têm 2 casas ou nenhuma vírgula.
test("normalizePtBrNumbers: 'R$ 123,8' -> 'R$ 123,80' (completa o zero da 1 casa decimal)", () => {
  assert.equal(normalizePtBrNumbers("O ticket foi de R$ 123,8."), "O ticket foi de R$ 123,80.");
});

test("normalizePtBrNumbers: 'R$ 4,5' -> 'R$ 4,50'", () => {
  assert.equal(normalizePtBrNumbers("Custou R$ 4,5."), "Custou R$ 4,50.");
});

test("normalizePtBrNumbers: 'R$ 123,62' (já 2 casas) permanece inalterado", () => {
  assert.equal(normalizePtBrNumbers("O ticket certo é R$ 123,62."), "O ticket certo é R$ 123,62.");
});

test("normalizePtBrNumbers: 'R$ 1.800' (sem vírgula nenhuma) permanece inalterado", () => {
  assert.equal(
    normalizePtBrNumbers("Receita de R$ 1.800 até hoje."),
    "Receita de R$ 1.800 até hoje.",
  );
});

test("normalizePtBrNumbers: 'R$ 5.370' (sem vírgula nenhuma) permanece inalterado", () => {
  assert.equal(normalizePtBrNumbers("Faturamento de R$ 5.370."), "Faturamento de R$ 5.370.");
});

test("normalizePtBrNumbers: percentual com 1 casa decimal NÃO ganha zero (regra é só pra R$)", () => {
  assert.equal(normalizePtBrNumbers("Ocupação de 33,1% hoje."), "Ocupação de 33,1% hoje.");
});

test("normalizePtBrNumbers: dias com 1 casa decimal NÃO ganha zero (regra é só pra R$)", () => {
  assert.equal(normalizePtBrNumbers("Faltam 107,2 dias."), "Faltam 107,2 dias.");
});

test("normalizePtBrNumbers: 'R$ 123,8' dentro de crase nunca é tocado", () => {
  assert.equal(
    normalizePtBrNumbers("Use `R$ 123,8` como exemplo."),
    "Use `R$ 123,8` como exemplo.",
  );
});

test("normalizePtBrNumbers: completar o zero é IDEMPOTENTE — rodar duas vezes dá o mesmo resultado", () => {
  const once = normalizePtBrNumbers("O ticket foi de R$ 123,8.");
  const twice = normalizePtBrNumbers(once);
  assert.equal(once, "O ticket foi de R$ 123,80.");
  assert.equal(twice, once);
});

test("normalizePtBrNumbers: 'R$ 123.8' (ponto decimal, 1 casa) vira 'R$ 123,80' — as duas regras (decimal->vírgula + completa zero) se somam", () => {
  assert.equal(normalizePtBrNumbers("O ticket foi de R$ 123.8."), "O ticket foi de R$ 123,80.");
});

// FASE IA-12 (item 2) — rodada 11: o motor entrega perClient (ticket médio) com a precisão bruta de
// uma divisão de ponto flutuante — sem arredondamento aqui, a IA via esses números literais e tentava
// obedecer a regra 24 ("centavos EXATOS") escrevendo-os inteiros, ou vazava o próprio raciocínio de
// arredondamento pro texto. Casos reais da rodada 11 (ticket_current_month/ticket_previous_month).
test("normalizePtBrNumbers: 'R$ 167,2972972972973' (perClient bruto, >2 casas) arredonda pro centavo — caso real da rodada 11", () => {
  assert.equal(
    normalizePtBrNumbers(
      "O ticket médio por cliente é de R$ 167,2972972972973 (ticket_current_month).",
    ),
    "O ticket médio por cliente é de R$ 167,30 (ticket_current_month).",
  );
});

test("normalizePtBrNumbers: 'R$ 193,86363636363637' (perClient bruto, >2 casas) arredonda pro centavo — caso real da rodada 11", () => {
  assert.equal(
    normalizePtBrNumbers("R$ 193,86363636363637 (ticket_previous_month)."),
    "R$ 193,86 (ticket_previous_month).",
  );
});

test("normalizePtBrNumbers: >2 casas decimais com ponto de milhar NO INTEIRO (ex.: 'R$ 1.234,5678') arredonda e preserva o milhar", () => {
  assert.equal(
    normalizePtBrNumbers("Receita de R$ 1.234,5678 no total."),
    "Receita de R$ 1.234,57 no total.",
  );
});

test("normalizePtBrNumbers: >2 casas decimais com PONTO como separador decimal (sem vírgula nenhuma) também arredonda", () => {
  assert.equal(normalizePtBrNumbers("O ticket foi de R$ 123.6176."), "O ticket foi de R$ 123,62.");
});

test("normalizePtBrNumbers: arredondamento com CARRY pros centavos (99,996 -> 100,00) soma 1 na parte inteira corretamente", () => {
  assert.equal(normalizePtBrNumbers("O total foi R$ 99,996."), "O total foi R$ 100,00.");
});

test("normalizePtBrNumbers: >2 casas decimais NUNCA toca 'R$ 1.800'/'R$ 5.370' (inteiros com separador de milhar, sem decimal)", () => {
  assert.equal(
    normalizePtBrNumbers("Receita de R$ 1.800 até hoje."),
    "Receita de R$ 1.800 até hoje.",
  );
  assert.equal(normalizePtBrNumbers("Faturamento de R$ 5.370."), "Faturamento de R$ 5.370.");
});

test("normalizePtBrNumbers: >2 casas decimais NUNCA toca 'R$ 123,62' (já 2 casas) nem 'R$ 123,80' (1 casa completada)", () => {
  assert.equal(normalizePtBrNumbers("O ticket certo é R$ 123,62."), "O ticket certo é R$ 123,62.");
  assert.equal(normalizePtBrNumbers("O ticket foi de R$ 123,8."), "O ticket foi de R$ 123,80.");
});

test("normalizePtBrNumbers: arredondamento de >2 casas decimais é IDEMPOTENTE — rodar duas vezes dá o mesmo resultado", () => {
  const once = normalizePtBrNumbers("O ticket médio é de R$ 167,2972972972973.");
  const twice = normalizePtBrNumbers(once);
  assert.equal(once, "O ticket médio é de R$ 167,30.");
  assert.equal(twice, once);
});

test("normalizePtBrNumbers: >2 casas decimais dentro de crase nunca é tocado", () => {
  assert.equal(
    normalizePtBrNumbers("Use `R$ 167,2972972972973` como exemplo."),
    "Use `R$ 167,2972972972973` como exemplo.",
  );
});

test("normalizePtBrNumbers: texto real completo da rodada 11 (dois valores de ticket médio) arredonda os dois, sem afetar o resto da frase", () => {
  assert.equal(
    normalizePtBrNumbers(
      "No mês atual, o ticket médio por cliente é de R$ 167,2972972972973 (ticket_current_month). No mês anterior foi de R$ 193,86363636363637 (ticket_previous_month).",
    ),
    "No mês atual, o ticket médio por cliente é de R$ 167,30 (ticket_current_month). No mês anterior foi de R$ 193,86 (ticket_previous_month).",
  );
});
