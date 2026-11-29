// Guarda estática (FASE LIMPEZA-1): a conexão individual de WhatsApp (Meta/
// Evolution por profissional) e a "Recepcionista IA" saíram do app — ver
// comentários em whatsapp.tsx, whatsapp.index.tsx, whatsapp.config.tsx e
// whatsapp-lembretes.tsx. As rotas em si NÃO foram apagadas (reversível por
// revert do commit), só ficaram inalcançáveis via beforeLoad. Este teste
// garante que:
//   1. nenhum componente alcançável (mais.tsx e os outros tocados nesta
//      fase) volte a linkar pra /whatsapp, /integracoes ou /governanca;
//   2. as strings de maquete/alerta falso removidas nesta fase não
//      reapareçam nesses mesmos componentes alcançáveis;
//   3. as rotas escondidas continuam redirecionando pra /mais.
// Os arquivos das rotas escondidas (whatsapp*.tsx, governanca.tsx,
// integracoes.tsx) ficam de fora das checagens 1 e 2 de propósito: seu
// conteúdo interno foi mantido intacto (inclusive os textos/links antigos),
// só a rota ficou inalcançável — é esperado que ainda contenham essas
// strings no próprio arquivo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const REACHABLE_FILES_THAT_SHOULD_NEVER_LINK_TO_INDIVIDUAL_WHATSAPP = [
  "src/routes/_authenticated/mais.tsx",
  "src/routes/_authenticated/dashboard.tsx",
  "src/routes/_authenticated/clientes.$id.tsx",
  "src/routes/_authenticated/meu-espaco.tsx",
  "src/routes/_authenticated/servicos.$id.tsx",
  "src/routes/_authenticated/marketing.ia.tsx",
  "src/routes/_authenticated/marketing.$id.tsx",
];

test("nenhum componente alcançável linka pra /whatsapp, /integracoes ou /governanca", () => {
  for (const file of REACHABLE_FILES_THAT_SHOULD_NEVER_LINK_TO_INDIVIDUAL_WHATSAPP) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /to=["']\/whatsapp|to:\s*["']\/whatsapp|href=["']\/whatsapp/,
      `${file} ainda linka pra /whatsapp — a conexão individual saiu do app (FASE LIMPEZA-1)`,
    );
    assert.doesNotMatch(
      src,
      /to=["']\/integracoes|to:\s*["']\/integracoes|href=["']\/integracoes/,
      `${file} ainda linka pra /integracoes — página inteira é maquete, escondida nesta fase`,
    );
    assert.doesNotMatch(
      src,
      /to=["']\/governanca|to:\s*["']\/governanca|href=["']\/governanca/,
      `${file} ainda linka pra /governanca — página inteira é maquete, escondida nesta fase`,
    );
  }
});

test("'mais.tsx' não tem mais o atalho de WhatsApp/Recepcionista IA no menu", () => {
  const src = readFileSync("src/routes/_authenticated/mais.tsx", "utf8");
  assert.doesNotMatch(src, /label:\s*"WhatsApp"/);
  assert.doesNotMatch(src, /Recepcionista IA/);
});

const FAKE_STRINGS_THAT_SHOULD_NEVER_REAPPEAR = [
  "WhatsApp Business desconectado",
  "Resposta média no WhatsApp",
  "3 usuários com permissões amplas",
];

test("strings de maquete/alerta falso removidas nesta fase não voltam em componentes alcançáveis", () => {
  for (const file of REACHABLE_FILES_THAT_SHOULD_NEVER_LINK_TO_INDIVIDUAL_WHATSAPP) {
    const src = readFileSync(file, "utf8");
    for (const needle of FAKE_STRINGS_THAT_SHOULD_NEVER_REAPPEAR) {
      assert.ok(
        !src.includes(needle),
        `${file} contém "${needle}" — essa string fake foi removida na FASE LIMPEZA-1`,
      );
    }
  }
});

test("dashboard.tsx não tem mais os RowLine fixos de 'Avaliações'/'WhatsApp' com valor 0 nem os mini-gráficos decorativos", () => {
  const src = readFileSync("src/routes/_authenticated/dashboard.tsx", "utf8");
  assert.doesNotMatch(src, /label="Avaliações"\s+value=\{0\}/);
  assert.doesNotMatch(src, /label="WhatsApp"\s+value=\{0\}/);
  assert.doesNotMatch(src, /<MiniLine/);
  assert.doesNotMatch(src, /<BarsMini/);
});

test("meu-espaco.tsx não tem mais a barra de 'meta do dia' fixa em 62%", () => {
  const src = readFileSync("src/routes/_authenticated/meu-espaco.tsx", "utf8");
  assert.doesNotMatch(src, /dayProgress/);
  assert.doesNotMatch(src, /62/);
});

const HIDDEN_ROUTES_THAT_SHOULD_REDIRECT_TO_MAIS = [
  "src/routes/_authenticated/whatsapp.tsx",
  "src/routes/_authenticated/whatsapp.index.tsx",
  "src/routes/_authenticated/whatsapp.$id.tsx",
  "src/routes/_authenticated/whatsapp.config.tsx",
  "src/routes/_authenticated/whatsapp-lembretes.tsx",
  "src/routes/_authenticated/governanca.tsx",
  "src/routes/_authenticated/integracoes.tsx",
];

test("rotas escondidas na FASE LIMPEZA-1 têm beforeLoad redirecionando pra /mais", () => {
  for (const file of HIDDEN_ROUTES_THAT_SHOULD_REDIRECT_TO_MAIS) {
    const src = readFileSync(file, "utf8");
    assert.match(
      src,
      /beforeLoad:\s*\(\)\s*=>\s*\{\s*throw redirect\(\{\s*to:\s*["']\/mais["']\s*\}\);?\s*\}/,
      `${file} não tem beforeLoad redirecionando pra /mais`,
    );
  }
});
