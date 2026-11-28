// FASE IA-12 (item 3) — rodada 11: a pergunta "Qual o ticket médio por cliente?" (chat,
// claude-haiku-5-5 low) devolveu o PRÓPRIO raciocínio direto na resposta que a dona lê: "...? Preciso
// arredondar pelo formato pt-BR com centavos exatos do bloco, então o valor exato é perClient =
// 167,2972972972973 — porém o bloco traz esse número com muitas casas decimais, e a regra pede
// centavos exatos, então vou usar R$ 167,30... Hmm, para não contrariar a regra de não arredondar...
// Resposta final: No mês atual, o ticket médio por cliente é de R$ 167,2972972972973
// (ticket_current_month)...". Causa: a regra 24 antiga ("centavos EXATOS... nunca arredonde") travou
// o modelo entre duas exigências que pareciam contraditórias (ver system-prompt.ts, regra 24
// reescrita nesta fase) — mas mesmo com a regra corrigida, é melhor ter uma rede de segurança
// determinística pro caso de o modelo "pensar em voz alta" de novo.
//
// Função pura (string -> string): se o texto tiver o marcador literal "Resposta final:" (com ou sem
// negrito markdown — "**Resposta final:**"/"**Resposta final**:"), mantém SÓ o que vem depois do
// marcador — tudo antes (o raciocínio) é descartado. Sem o marcador, o texto nunca é alterado.
//
// Deliberadamente NÃO tenta adivinhar outros padrões de raciocínio ("Hmm", "Preciso", "vou pensar",
// "porém a regra pede") — são frases soltas demais, comuns até em texto legítimo, pra remover com
// segurança sem um marcador explícito. Só este marcador, documentado, é reconhecido.
//
// LIMITAÇÃO CONHECIDA (documentada, não corrigida nesta fase): o marcador é reconhecido com "R"
// maiúsculo em "Resposta" — é assim que o modelo escreve esse header quando está "pensando em voz
// alta" (como um título de seção). Uma frase legítima que comece, por acaso, com "Resposta final:"
// (ex.: um parágrafo formal que abre exatamente com essas palavras) seria cortada da mesma forma —
// não há como distinguir isso do vazamento de raciocínio sem mais contexto, e isso nunca apareceu nos
// textos reais desta fase. Uma ocorrência COMUM em prosa corrida (ex.: "...chegamos à resposta final:
// recuperar clientes inativos") normalmente vem em minúsculo — por não ser início de frase — e por
// isso NUNCA dispara aqui (o "R" minúsculo não casa com o regex, que é case-sensitive de propósito).
const REASONING_FINAL_MARKER_RE = /\*{0,2}\s*Resposta final\s*\*{0,2}\s*:\s*\*{0,2}\s*/;

/** Corta tudo ANTES do marcador "Resposta final:" (com ou sem negrito) — mantém só o que vem depois.
 * Sem o marcador, devolve o texto inalterado. Ver comentário do arquivo pra limitação conhecida. */
export function stripReasoningLeak(text: string): string {
  const match = REASONING_FINAL_MARKER_RE.exec(text);
  if (!match) return text;
  return text.slice(match.index + match[0].length);
}

/** true quando o texto contém o marcador "Resposta final:" (ver stripReasoningLeak) — usado pelo
 * verificador do Laboratório pra avisar quando a IA vazou o próprio raciocínio, mesmo que a produção
 * já corrija o texto final (ver verifier.ts). */
export function hasReasoningLeakMarker(text: string): boolean {
  return REASONING_FINAL_MARKER_RE.test(text);
}
