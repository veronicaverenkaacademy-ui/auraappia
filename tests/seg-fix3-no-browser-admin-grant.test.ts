// FASE SEG-FIX-3 — guarda estática: nenhuma ocorrência de código real
// (fora de comentário `//`) grava `user_type: "professional"` em src/**.
// Esse metadata era lido pelo trigger grant_admin_on_new_user (agora um
// no-op, ver migração 20261213150000) sem nenhuma checagem server-side —
// voltar a escrevê-lo em qualquer lugar reabriria a mesma superfície, mesmo
// com o trigger desligado (alguém podia religar o trigger sem notar o
// metadata ainda sendo gravado). Comentários que só MENCIONAM "user_type"
// (histórico/explicação) continuam permitidos — só o literal de código é
// proibido.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

test('nenhum arquivo em src/** grava user_type:"professional" fora de um comentário //', () => {
  const offenders: string[] = [];
  for (const file of listSourceFiles("src")) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      const idx = line.indexOf("user_type");
      if (idx === -1) return;
      const commentIdx = line.indexOf("//");
      const isInsideLineComment = commentIdx !== -1 && commentIdx <= idx;
      if (!isInsideLineComment) {
        offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `encontrei "user_type" fora de comentário // (código real) — ver linhas:\n${offenders.join("\n")}`,
  );
});
