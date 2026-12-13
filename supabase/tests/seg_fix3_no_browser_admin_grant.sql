-- FASE SEG-FIX-3 — suíte ANTES/DEPOIS pra fechar a concessão de 'admin' por
-- metadata do navegador (public.grant_admin_on_new_user(), AFTER INSERT em
-- auth.users). Padrão ZZFX_ já usado nas demais suítes deste repositório
-- (ver supabase/tests/seg_fix1_user_roles_rls.sql) — fixtures sintéticas com
-- e-mail zz-fixture-...@invalid.test (sentinela), tudo dentro de uma única
-- transação terminada em ROLLBACK, nada persiste.
--
-- Seção 1 roda contra o estado ATUAL do banco (migração ainda não aplicada
-- nesta transação) — prova que o comportamento antigo (vulnerável) existe de
-- verdade hoje. Seção 2 aplica a migração 20261213150000 por cima, na mesma
-- transação. Seção 3 repete o cenário (prova que fecha) + confirma que o
-- caminho seguro (INSERT direto em user_roles, como claimProfessionalRoleCore
-- faz) continua dando seed nos gatilhos AFTER INSERT ON user_roles, e que
-- reaplicar a migração (idempotência) e checar assinatura/SECURITY DEFINER
-- continuam intactos.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TEMP TABLE zzfx_ids (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
INSERT INTO zzfx_ids (k, v) VALUES
  ('pro_antes_fix', gen_random_uuid()),
  ('pro_depois_fix', gen_random_uuid()),
  ('pro_claim_seguro', gen_random_uuid());

-- ===== SEÇÃO 1 — ANTES da migração: prova que o bug existe hoje =====
DO $before$
DECLARE
  v_pro_antes uuid := (SELECT v FROM zzfx_ids WHERE k='pro_antes_fix');
  v_n int;
BEGIN
  INSERT INTO auth.users
    (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
     created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  SELECT v_pro_antes, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz-fixture-'||v_pro_antes||'@invalid.test', '', now(), now(), now(), '{}',
         jsonb_build_object('user_type', 'professional');

  SELECT count(*) INTO v_n FROM public.user_roles
    WHERE user_id = v_pro_antes AND role = 'admin';
  IF v_n <> 1 THEN
    RAISE EXCEPTION
      'SEÇÃO 1: esperava 1 linha admin em user_roles pro caminho antigo (ANTES da migração) — achei %. O trigger mudou de comportamento antes do esperado?',
      v_n;
  END IF;
  RAISE NOTICE 'SEÇÃO 1 OK: comportamento antigo confirmado (metadata do navegador concede admin).';
END;
$before$;

-- ===== SEÇÃO 2 — aplica a migração (mesmo corpo do arquivo real) =====
CREATE OR REPLACE FUNCTION public.grant_admin_on_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN NEW;
END; $$;

-- ===== SEÇÃO 3 — DEPOIS da migração =====
DO $after$
DECLARE
  v_pro_depois uuid := (SELECT v FROM zzfx_ids WHERE k='pro_depois_fix');
  v_pro_claim uuid := (SELECT v FROM zzfx_ids WHERE k='pro_claim_seguro');
  v_n int;
  v_n_levels int;
  v_n_automations int;
  v_def text;
BEGIN
  -- 3a. Mesmo cenário da Seção 1 (metadata user_type=professional) — agora
  -- NENHUMA linha deve aparecer em user_roles (4a: regressão do navegador).
  INSERT INTO auth.users
    (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
     created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  SELECT v_pro_depois, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz-fixture-'||v_pro_depois||'@invalid.test', '', now(), now(), now(), '{}',
         jsonb_build_object('user_type', 'professional');

  SELECT count(*) INTO v_n FROM public.user_roles WHERE user_id = v_pro_depois;
  IF v_n <> 0 THEN
    RAISE EXCEPTION
      'SEÇÃO 3a: esperava ZERO linhas em user_roles pro cadastro com metadata user_type=professional (DEPOIS da migração) — achei %. O trigger ainda está concedendo papel por metadata.',
      v_n;
  END IF;

  -- 3b (4b): caminho seguro — claimProfessionalRoleCore faz um INSERT direto
  -- em user_roles (via service_role, sem passar pelo trigger de auth.users).
  -- Simula exatamente isso aqui e confirma que os gatilhos AFTER INSERT ON
  -- user_roles (seed de access_levels e automações) continuam disparando
  -- normalmente — eles nunca dependeram do trigger de auth.users que esta
  -- migração zerou.
  INSERT INTO auth.users
    (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
     created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  SELECT v_pro_claim, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz-fixture-'||v_pro_claim||'@invalid.test', '', now(), now(), now(), '{}', '{}'::jsonb;

  INSERT INTO public.user_roles (user_id, role) VALUES (v_pro_claim, 'admin');

  SELECT count(*) INTO v_n_levels FROM public.access_levels WHERE owner_id = v_pro_claim;
  SELECT count(*) INTO v_n_automations FROM public.automations WHERE owner_id = v_pro_claim;
  IF v_n_levels <> 3 THEN
    RAISE EXCEPTION
      'SEÇÃO 3b: esperava 3 níveis de acesso semeados pro owner % (caminho claim) — achei %. on_user_roles_seed_access_levels parou de disparar pra INSERT direto?',
      v_pro_claim, v_n_levels;
  END IF;
  IF v_n_automations <> 4 THEN
    RAISE EXCEPTION
      'SEÇÃO 3b: esperava 4 automações semeadas pro owner % (caminho claim) — achei %. on_user_roles_seed_system_automations parou de disparar pra INSERT direto?',
      v_pro_claim, v_n_automations;
  END IF;

  -- 3c. Idempotência da migração em si (CREATE OR REPLACE reaplicado).
  EXECUTE $mig$
    CREATE OR REPLACE FUNCTION public.grant_admin_on_new_user()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
    BEGIN
      RETURN NEW;
    END; $body$;
  $mig$;

  -- 3d. Assinatura/SECURITY DEFINER/search_path e trigger continuam como
  -- antes (só o corpo mudou).
  SELECT pg_get_functiondef('public.grant_admin_on_new_user()'::regprocedure) INTO v_def;
  IF v_def !~ 'SECURITY DEFINER' THEN
    RAISE EXCEPTION 'SEÇÃO 3d: função perdeu SECURITY DEFINER.';
  END IF;
  IF v_def !~ 'search_path TO ''public''' AND v_def !~ 'SET search_path TO ''public''' THEN
    RAISE EXCEPTION 'SEÇÃO 3d: função perdeu SET search_path = public. Definição: %', v_def;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'on_auth_user_grant_admin' AND tgrelid = 'auth.users'::regclass
  ) THEN
    RAISE EXCEPTION 'SEÇÃO 3d: trigger on_auth_user_grant_admin não existe mais em auth.users (deveria ter sido mantido, só o corpo da função mudou).';
  END IF;

  RAISE NOTICE 'SEÇÃO 3 OK: metadata do navegador não concede mais admin (3a); seed de user_roles continua disparando pro caminho claim (3b); migração idempotente (3c); assinatura/SECURITY DEFINER/trigger preservados (3d).';
END;
$after$;

ROLLBACK;
