// FASE SEG-FIX-1 — guarda estática confirmando que a camada TS (src/lib/
// team.functions.ts e src/lib/team.ts) já está e continua alinhada com o
// endurecimento de RLS/GRANT feito em user_roles pela migration
// 20261129200000_seg_fix1_user_roles_rls.sql (ver verificação prévia 1(a)/1(c)
// do PR): nenhuma escrita em user_roles feita por código desta aplicação
// depende do GRANT de INSERT/UPDATE/DELETE que foi revogado de
// `authenticated`, e a única leitura pelo navegador continua escopada à
// própria linha. Não testa lógica de negócio (isso já é responsabilidade de
// outros testes/fases) — só a forma de acesso ao banco, pra travar esta
// garantia contra regressão futura.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const teamFunctionsSrc = readFileSync(
  new URL("../src/lib/team.functions.ts", import.meta.url),
  "utf8",
);
const teamSrc = readFileSync(new URL("../src/lib/team.ts", import.meta.url), "utf8");

test("GUARDA: toda escrita em user_roles em team.functions.ts usa supabaseAdmin (service_role), nunca o cliente `supabase` escopado por RLS", () => {
  const writeCalls = [
    ...teamFunctionsSrc.matchAll(
      /(\w+)\s*\.\s*from\("user_roles"\)\s*\.\s*(insert|delete|update|upsert)\(/g,
    ),
  ];
  assert.ok(
    writeCalls.length >= 3,
    `esperado pelo menos 3 escritas em user_roles, achei ${writeCalls.length}`,
  );
  for (const [, receiver, method] of writeCalls) {
    assert.equal(
      receiver,
      "supabaseAdmin",
      `escrita .${method}() em user_roles via '${receiver}' — deveria ser supabaseAdmin (service_role), já que authenticated não tem mais INSERT/UPDATE/DELETE em user_roles (migration SEG-FIX-1)`,
    );
  }
});

test("GUARDA: updateMemberRole escopa o alvo por owner_id = userId ANTES de qualquer escrita em user_roles (defesa em profundidade, intocada por esta fase)", () => {
  const start = teamFunctionsSrc.indexOf("export const updateMemberRole");
  const end = teamFunctionsSrc.indexOf("\n  });", start);
  const body = teamFunctionsSrc.slice(start, end);
  const ownerCheckIdx = body.search(/\.eq\("owner_id",\s*userId\)/);
  const userRolesWriteIdx = body.indexOf('from("user_roles")');
  assert.ok(ownerCheckIdx > -1, "updateMemberRole deveria checar owner_id = userId");
  assert.ok(userRolesWriteIdx > -1, "updateMemberRole deveria escrever em user_roles");
  assert.ok(
    ownerCheckIdx < userRolesWriteIdx,
    "a checagem de owner_id deve vir ANTES da escrita em user_roles, não depois",
  );
});

test("GUARDA: createTeamMember e updateMemberRole checam is_admin() antes de qualquer escrita em user_roles", () => {
  for (const fnName of ["createTeamMember", "updateMemberRole"]) {
    const start = teamFunctionsSrc.indexOf(`export const ${fnName}`);
    const end = teamFunctionsSrc.indexOf("\n  });", start);
    const body = teamFunctionsSrc.slice(start, end);
    const adminCheckIdx = body.indexOf('rpc("is_admin"');
    const userRolesWriteIdx = body.indexOf('from("user_roles")');
    assert.ok(adminCheckIdx > -1, `${fnName} deveria checar is_admin()`);
    assert.ok(
      adminCheckIdx < userRolesWriteIdx,
      `${fnName}: checagem de is_admin() deve vir antes da escrita em user_roles`,
    );
  }
});

test("GUARDA: getCurrentRole() (único ponto do navegador que lê user_roles) continua escopado à própria linha (user_id = u.user.id) — nunca lê papel de outra pessoa", () => {
  const start = teamSrc.indexOf("export async function getCurrentRole");
  const end = teamSrc.indexOf("\n}\n", start) + 2;
  const body = teamSrc.slice(start, end);
  assert.match(body, /\.from\("user_roles"\)/);
  // exatamente UM filtro .eq("user_id", ...) nesta função, e tem que ser
  // sobre u.user.id — qualquer outro valor (ou um segundo filtro) ampliaria
  // a leitura pra além da própria linha.
  const userIdFilters = [...body.matchAll(/\.eq\("user_id",\s*([^)]+)\)/g)];
  assert.equal(
    userIdFilters.length,
    1,
    `esperado 1 filtro .eq("user_id", ...), achei ${userIdFilters.length}`,
  );
  assert.equal(userIdFilters[0][1].trim(), "u.user.id");
});

test("GUARDA: nenhum outro arquivo em src/lib lê user_roles pelo cliente `supabase` (escopado por RLS) filtrando por um user_id que não seja o do próprio chamador — só team.ts:getCurrentRole deveria tocar essa tabela pelo lado do navegador", () => {
  // Esta suíte não varre todo src/ (isso já foi feito manualmente na
  // verificação prévia 1(a) do PR, com as 6 ocorrências documentadas no
  // cabeçalho da migration). Este teste só trava o ÚNICO ponto conhecido de
  // leitura pelo navegador contra uma regressão silenciosa de escopo.
  assert.match(
    teamSrc,
    /\.from\("user_roles"\)\s*\n?\s*\.select\("role"\)\s*\n?\s*\.eq\("user_id",\s*u\.user\.id\)/,
  );
});
