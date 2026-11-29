// FASE SEG-FIX-2 (item 3d) — guarda estática de updateMyClientProfile
// (src/lib/clientPortal.functions.ts). Mesma limitação de clients.ts: este
// arquivo é um createServerFn que importa requireSupabaseAuth via alias
// "@/...", inviável de importar direto num `node --test` sem bundler — por
// isso a prova é no texto-fonte, não no comportamento em runtime.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/lib/clientPortal.functions.ts", import.meta.url), "utf8");

function updateProfileBody(): string {
  const start = src.indexOf("export const updateMyClientProfile");
  const end = src.indexOf("\n  });", start) + 6;
  return src.slice(start, end);
}

test("GUARDA: updateMyClientProfile usa .maybeSingle() — nunca mais .single() (0 linhas não é um erro técnico)", () => {
  const body = updateProfileBody();
  assert.match(body, /\.maybeSingle\(\)/);
  assert.doesNotMatch(body, /\.single\(\)/);
});

test("GUARDA: 0 linhas (maybeSingle devolveu null) lança a mensagem amigável exata, em português", () => {
  const body = updateProfileBody();
  assert.match(
    body,
    /if\s*\(!updated\)\s*\{\s*\n\s*throw new Error\("Não encontramos seu cadastro neste estúdio\."\);/,
  );
});

test("GUARDA: qualquer erro do banco é logado no servidor e nunca repassado cru (error.message) pro chamador", () => {
  const body = updateProfileBody();
  assert.match(body, /console\.error\(/);
  assert.doesNotMatch(body, /throw new Error\(error\.message\)/);
});

test("GUARDA: UpdateProfileInput (schema do Zod) não tem campo `phone` — o portal não permite editar telefone por esta tela", () => {
  const start = src.indexOf("const UpdateProfileInput");
  const end = src.indexOf("});", start) + 3;
  const schemaBody = src.slice(start, end);
  assert.doesNotMatch(schemaBody, /\bphone\s*:/);
});
