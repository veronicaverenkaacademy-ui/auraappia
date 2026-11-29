-- Rollback de 20261129200000_seg_fix1_user_roles_rls.sql — restaura EXATAMENTE
-- o estado anterior confirmado por consulta ao catálogo em 2026-11-29 (ver o
-- cabeçalho da migration para a consulta e os valores lidos):
--   - policy user_roles_admin_all (FOR ALL, TO authenticated, USING/CHECK
--     is_admin(auth.uid())) recriada.
--   - GRANT ALL de volta pra anon em user_roles (os 7 privilégios de tabela).
--   - GRANT de volta pra authenticated de INSERT/UPDATE/DELETE/TRUNCATE/
--     REFERENCES/TRIGGER em user_roles (SELECT nunca foi revogado dela).
--   - protect_access_level_id_update volta a ter o ramo delegado sem a
--     exclusão de auto-alvo.
-- ATENÇÃO: isto reabre S1-01 e S2-03 — só usar em caso de reversão de
-- emergência desta fase, nunca como operação de rotina.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

-- ===== SEÇÃO A — restaura RLS/GRANT de user_roles =====
DROP POLICY IF EXISTS user_roles_admin_all ON public.user_roles;
CREATE POLICY user_roles_admin_all ON public.user_roles FOR ALL TO authenticated
  USING (is_admin(auth.uid()))
  WITH CHECK (is_admin(auth.uid()));

GRANT ALL ON public.user_roles TO anon;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.user_roles TO authenticated;

-- ===== SEÇÃO B — restaura protect_access_level_id_update sem a exclusão =====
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
    ELSIF staff_can(OLD.owner_id, 'team', 'edit') THEN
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
