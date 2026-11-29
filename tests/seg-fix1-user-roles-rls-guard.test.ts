// FASE SEG-FIX-1 — guarda estática permanente contra a regressão de S1-01.
// user_roles não tem (e não pode ter, pelo próprio schema: id/user_id/role/
// granted_by/created_at, sem owner_id/company_id) nenhuma coluna de escopo
// de empresa — por isso NENHUMA migration futura deve voltar a criar uma
// policy "FOR ALL" nela baseada só em is_admin(auth.uid()) (exatamente o bug
// fechado pela migration 20261129200000_seg_fix1_user_roles_rls.sql: qualquer
// admin de QUALQUER empresa conseguia ler/escrever a linha de QUALQUER outro
// usuário), nem voltar a conceder INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/
// TRIGGER pra anon/authenticated nessa tabela. Este teste varre TODO o
// diretório supabase/migrations/ (não supabase/migrations_rollback/ — o
// rollback É esperado recriar exatamente isso, de propósito, só pra reverter
// esta fase em caso de emergência) e falha se qualquer arquivo, presente ou
// futuro, reintroduzir qualquer um dos dois padrões.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const migrationsDir = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const SEG_FIX1_MIGRATION = "20261129200000_seg_fix1_user_roles_rls.sql";
// Só migrations FUTURAS (nome > a desta fase, ordem lexicográfica == ordem
// cronológica pelo timestamp no nome) importam pra este guard — a migration
// histórica que originalmente criou a policy perigosa (achado S1-01 em si,
// já existia antes desta fase) é fato consumado e fechado pelo DROP POLICY
// desta migration; o guard só precisa impedir uma FUTURA reintrodução.
const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .filter((f) => f > SEG_FIX1_MIGRATION);

const DANGEROUS_POLICY_RE =
  /CREATE\s+POLICY\s+\S+\s+ON\s+public\.user_roles\s+FOR\s+ALL[\s\S]{0,300}?is_admin\s*\(/i;
const DANGEROUS_GRANT_RE =
  /GRANT\s+[\w,\s]*\b(?:INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)\b[\w,\s]*\s+ON\s+(?:public\.)?user_roles\s+TO\s+[\w,\s]*\b(?:anon|authenticated)\b/i;

test("GUARDA: nenhuma migration em supabase/migrations/ recria a policy FOR ALL de user_roles baseada só em is_admin() (S1-01)", () => {
  for (const file of migrationFiles) {
    const sql = readFileSync(migrationsDir + file, "utf8");
    assert.doesNotMatch(
      sql,
      DANGEROUS_POLICY_RE,
      `${file}: recria 'FOR ALL ... is_admin(...)' em public.user_roles — reabre S1-01 (sem escopo de empresa)`,
    );
  }
});

test("GUARDA: nenhuma migration em supabase/migrations/ concede INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER em user_roles pra anon/authenticated", () => {
  for (const file of migrationFiles) {
    const sql = readFileSync(migrationsDir + file, "utf8");
    assert.doesNotMatch(
      sql,
      DANGEROUS_GRANT_RE,
      `${file}: concede privilégio de escrita/full-table em public.user_roles pra anon/authenticated — reabre a superfície de S1-01`,
    );
  }
});

test("GUARDA: a própria suíte de regex reconhece o padrão perigoso (não é um regex morto) — exemplos sintéticos, não SQL real do repositório", () => {
  const perigosoPolicy =
    "CREATE POLICY user_roles_admin_all ON public.user_roles FOR ALL TO authenticated USING (is_admin(auth.uid()));";
  const perigosoGrant = "GRANT INSERT, UPDATE ON public.user_roles TO authenticated;";
  assert.match(perigosoPolicy, DANGEROUS_POLICY_RE);
  assert.match(perigosoGrant, DANGEROUS_GRANT_RE);
});

test("GUARDA: a migration 20261129200000_seg_fix1_user_roles_rls.sql existe, dropa a policy antiga e revoga os privilégios perigosos", () => {
  const sql = readFileSync(migrationsDir + "20261129200000_seg_fix1_user_roles_rls.sql", "utf8");
  assert.match(
    sql,
    /DROP\s+POLICY\s+IF\s+EXISTS\s+user_roles_admin_all\s+ON\s+public\.user_roles/i,
  );
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+public\.user_roles\s+FROM\s+anon/i);
  assert.match(
    sql,
    /REVOKE\s+INSERT,\s*UPDATE,\s*DELETE,\s*TRUNCATE,\s*REFERENCES,\s*TRIGGER\s+ON\s+public\.user_roles\s+FROM\s+authenticated/i,
  );
  // a própria migration, por ser SQL real do repositório, também não deve
  // disparar os dois regex de regressão acima.
  assert.doesNotMatch(sql, DANGEROUS_POLICY_RE);
  assert.doesNotMatch(sql, DANGEROUS_GRANT_RE);
});

test("GUARDA: protect_access_level_id_update (migration SEG-FIX-1) exclui auto-alvo do ramo delegado, sem tocar no ramo da dona", () => {
  const sql = readFileSync(migrationsDir + "20261129200000_seg_fix1_user_roles_rls.sql", "utf8");
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.protect_access_level_id_update");
  assert.ok(start > -1, "função protect_access_level_id_update não encontrada na migration");
  const body = sql.slice(start);
  assert.match(body, /auth\.uid\(\)\s*=\s*OLD\.owner_id\s+THEN\s+RETURN NEW/);
  assert.match(
    body,
    /OLD\.user_id\s+IS\s+DISTINCT\s+FROM\s+auth\.uid\(\)\s+AND\s+staff_can\(OLD\.owner_id,\s*'team',\s*'edit'\)/,
  );
});
