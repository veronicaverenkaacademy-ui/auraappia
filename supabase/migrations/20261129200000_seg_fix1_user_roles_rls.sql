-- FASE SEG-FIX-1 — fecha dois achados da auditoria somente-leitura FASE SEG-1:
--
-- S1-01 (CRÍTICO): a policy `user_roles_admin_all` (FOR ALL, TO authenticated,
-- USING/CHECK `is_admin(auth.uid())`) não tem NENHUM filtro de empresa — ela só
-- checa se quem está chamando é admin de ALGUMA conta, nunca se a linha-alvo
-- (user_roles.user_id) pertence à empresa de quem chama. `user_roles` não tem
-- coluna de escopo (confirmado hoje via information_schema.columns: id,
-- user_id, role, granted_by, created_at — nenhuma owner_id/company_id). Ou
-- seja, QUALQUER admin (dona de QUALQUER conta) podia, antes desta migration,
-- ler, inserir, atualizar ou apagar a linha de user_roles de QUALQUER OUTRO
-- usuário do sistema — inclusive se conceder 'admin' a si mesma pra outro
-- user_id, ou apagar o papel admin de outra dona. A policy `user_roles_self_read`
-- (SELECT, TO authenticated, USING user_id = auth.uid()) é a única necessária
-- e fica intocada.
--
-- S2-03 (MÉDIO): o trigger `protect_access_level_id_update` (BEFORE UPDATE em
-- public.team_members) libera a troca de access_level_id em dois ramos: (1)
-- auth.uid() = OLD.owner_id (a dona — sempre permitido, intocado nesta
-- migration) e (2) staff_can(OLD.owner_id, 'team', 'edit') (permissão
-- delegada). O ramo (2) não excluía o caso da linha-alvo SER a própria
-- colaboradora: uma colaboradora com o nível "Gerente" (que a semente padrão
-- em seed_default_access_levels concede 'team'/'edit' = true, acesso total)
-- tem, via a policy `team_members_self_update` (FOR UPDATE, USING/CHECK
-- user_id = auth.uid()) e via GRANT de coluna completo em access_level_id
-- para `authenticated` (confirmado hoje em information_schema.role_column_grants
-- — sem nenhuma restrição de coluna), uma rota completa pra UPDATE na própria
-- linha de team_members alterando seu próprio access_level_id — e o trigger,
-- antes desta correção, aprovava isso porque staff_can(OLD.owner_id,'team','edit')
-- dá true pra ela mesma. Ou seja, uma colaboradora com permissão delegada de
-- "editar equipe" podia usar essa mesma permissão pra auto-promover seu
-- próprio nível de acesso. O fix é só excluir o auto-alvo do ramo delegado —
-- o ramo da dona (owner_id) continua sempre permitido, intocado.
--
-- Verificação prévia feita hoje (2026-11-29), antes de escrever esta migration
-- (ver relatório do PR para a lista completa com evidência):
--  (a) único leitor de user_roles pelo navegador: getCurrentRole() em
--      src/lib/team.ts, sempre com .eq("user_id", u.user.id) — nunca lê papel
--      de outra pessoa. Escritas em user_roles (claim-professional-role.server.ts,
--      team.functions.ts) são todas via supabaseAdmin (service_role, que
--      ignora RLS e GRANT de tabela) ou via trigger SECURITY DEFINER
--      (grant_admin_on_new_user, em auth.users). supabase/functions não existe
--      neste repositório (nenhuma edge function a auditar).
--  (b) funções que referenciam user_roles direta ou indiretamente: has_role e
--      is_admin (ambas SECURITY DEFINER, leem a tabela direto — ignoram
--      qualquer GRANT/policy revogado aqui), grant_admin_on_new_user
--      (SECURITY DEFINER, trigger em auth.users, insere), e os dois triggers
--      AFTER INSERT em user_roles (on_user_roles_seed_access_levels/
--      on_user_roles_seed_system_automations, ambos SECURITY DEFINER, só leem
--      a própria linha NEW). staff_can, staff_access_kind,
--      current_team_member_id, marketing_can e protect_access_level_id_update
--      NÃO referenciam user_roles em nenhum ponto (confirmado lendo o corpo de
--      cada uma via pg_get_functiondef) — usam team_members/access_levels/
--      access_level_permissions, tabelas totalmente separadas. Logo, nenhuma
--      função INVOKER depende de SELECT amplo em user_roles: é seguro revogar.
--  (c) o navegador NUNCA precisa ler o papel de outra pessoa (só o próprio,
--      item a) — por isso esta migration NÃO cria nenhuma policy nova de
--      SELECT "equipe" ou "qualquer admin" em user_roles; só remove a policy
--      perigosa e mantém user_roles_self_read como estava.
--
-- ESTADO ANTES (confirmado por consulta direta ao catálogo em 2026-11-29,
-- ver supabase/tests/seg_fix1_user_roles_rls.sql para a mesma consulta):
--   pg_policy(user_roles): user_roles_admin_all (FOR ALL, TO authenticated,
--     USING/CHECK is_admin(auth.uid())) + user_roles_self_read (SELECT, TO
--     authenticated, USING user_id = auth.uid()).
--   information_schema.role_table_grants(user_roles): anon e authenticated
--     tinham os 7 privilégios de tabela (SELECT/INSERT/UPDATE/DELETE/
--     TRUNCATE/REFERENCES/TRIGGER) — equivalente a GRANT ALL pros dois.
--   protect_access_level_id_update: ramo delegado era só
--     "ELSIF staff_can(OLD.owner_id, 'team', 'edit') THEN RETURN NEW;" (sem a
--     exclusão de auto-alvo).
-- Essa é a linha de base que o rollback restaura.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

-- ===== SEÇÃO A — S1-01: fecha o RLS de user_roles =====
-- Remove a policy sem escopo de empresa. user_roles_self_read (intocada)
-- já é suficiente — verificação 1(c) confirmou que o navegador nunca precisa
-- ler papel de outra pessoa.
DROP POLICY IF EXISTS user_roles_admin_all ON public.user_roles;

-- Hardening de GRANT (defesa em profundidade, mesmo já protegido pela RLS
-- acima): anon não tem nenhuma policy aplicável a ela em user_roles — hoje
-- (RLS habilitada, relforcerowsecurity=false) isso já significa zero linhas
-- visíveis/graváveis pra anon, mas o GRANT de tabela completo ficava como
-- superfície exposta caso a RLS fosse desabilitada por engano no futuro.
REVOKE ALL ON public.user_roles FROM anon, PUBLIC;

-- authenticated mantém só SELECT (restrito a si mesma por user_roles_self_read,
-- a única policy de SELECT que resta) — todo o resto (INSERT/UPDATE/DELETE/
-- TRUNCATE/REFERENCES/TRIGGER) nunca é necessário pelo navegador: toda
-- escrita em user_roles no código desta aplicação passa por service_role
-- (supabaseAdmin) ou por um trigger SECURITY DEFINER, nenhum dos dois afetado
-- por este REVOKE (service_role e SECURITY DEFINER ignoram GRANT/RLS de
-- authenticated).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.user_roles FROM authenticated;

-- ===== SEÇÃO B — S2-03: exclui auto-alvo do ramo delegado =====
-- Mesma assinatura/retorno/SECURITY DEFINER/search_path da versão anterior —
-- só o ramo ELSIF ganha a exclusão "OLD.user_id IS DISTINCT FROM auth.uid()".
-- O ramo da dona (auth.uid() = OLD.owner_id) é um caminho separado, sempre
-- permitido, e permanece idêntico.
CREATE OR REPLACE FUNCTION public.protect_access_level_id_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.access_level_id IS DISTINCT FROM OLD.access_level_id THEN
    IF auth.uid() = OLD.owner_id THEN
      RETURN NEW;
    ELSIF OLD.user_id IS DISTINCT FROM auth.uid() AND staff_can(OLD.owner_id, 'team', 'edit') THEN
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Você não tem permissão para alterar o nível de acesso desta colaboradora.';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ===================== PROVA (comentário, não SQL executável) =====================
-- grep -n "is_admin(auth.uid())" supabase/migrations/20261129200000_seg_fix1_user_roles_rls.sql
-- não deve bater nenhuma linha CREATE POLICY desta migration (a policy que
-- usava essa condição sem escopo foi removida, não recriada).
