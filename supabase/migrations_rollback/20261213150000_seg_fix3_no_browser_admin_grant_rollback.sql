-- Rollback de 20261213150000_seg_fix3_no_browser_admin_grant.sql — restaura
-- EXATAMENTE a definição anterior de public.grant_admin_on_new_user() (a
-- mesma citada no cabeçalho "ESTADO ANTES" da migração, lida do repositório
-- em supabase/migrations/20260803210000_grant_admin_professional_only.sql).
-- ATENÇÃO: reabre o risco desta fase (concessão de 'admin' por metadata do
-- navegador, user_type='professional') — só usar em caso de reversão de
-- emergência. Trigger/função nunca foram removidos por nenhum dos dois
-- lados, então não há nada a recriar além do corpo da função.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

CREATE OR REPLACE FUNCTION public.grant_admin_on_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.raw_user_meta_data->>'user_type' = 'professional'
     AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = NEW.id) THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'admin')
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END; $$;

COMMENT ON FUNCTION public.grant_admin_on_new_user() IS
  'Concede admin em user_roles quando auth.users nasce com raw_user_meta_data user_type=''professional'' (ver src/routes/auth.tsx, fluxo /cadastro -> /auth?signup=true). Restaurado pelo rollback da FASE SEG-FIX-3.';

NOTIFY pgrst, 'reload schema';

COMMIT;
