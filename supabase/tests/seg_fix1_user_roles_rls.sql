-- FASE SEG-FIX-1 — suíte ANTES/DEPOIS pra S1-01 (RLS sem escopo de empresa em
-- user_roles) e S2-03 (colaboradora com permissão delegada 'team'/'edit'
-- auto-promovendo o próprio access_level_id). Padrão ZZFX_ já usado nas
-- demais suítes deste repositório (ver supabase/tests/
-- whatsapp_central_notifications_permissions.sql) — fixtures sintéticas com
-- e-mail zz-fixture-...@invalid.test (sentinela), tudo dentro de uma única
-- transação terminada em ROLLBACK, nada persiste.
--
-- Duas empresas sintéticas (owner_a/owner_b, cada uma via INSERT em
-- auth.users + user_roles role='admin', deixando os triggers reais
-- on_user_roles_seed_access_levels/on_user_roles_seed_system_automations
-- rodarem — exatamente o caminho real de cadastro de uma dona nova) e uma
-- colaboradora Gerente na empresa A (gerente_a, com 'team'/'edit'=true pela
-- semente padrão) + um segundo membro da equipe A (outro_membro_a) pra provar
-- que o uso LEGÍTIMO da permissão delegada (editar O NÍVEL DE OUTRA PESSOA)
-- continua funcionando depois do fix.
--
-- Seção 1 roda contra o estado ATUAL do banco (migration ainda não
-- aplicada nesta transação) — prova que os dois bugs existem. Seção 2 aplica
-- a migration 20261129200000_seg_fix1_user_roles_rls.sql por cima, na mesma
-- transação, e a Seção 3 repete os mesmos cenários (+ casos de não-regressão)
-- provando que os bugs fecham e nada legítimo quebra.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TEMP TABLE zzfx_ids (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
INSERT INTO zzfx_ids (k, v) VALUES
  ('owner_a', gen_random_uuid()), ('owner_b', gen_random_uuid()),
  ('gerente_a', gen_random_uuid()), ('outro_membro_a', gen_random_uuid()),
  ('vitima_qualquer', gen_random_uuid());

DO $setup$
DECLARE
  v_owner_a uuid := (SELECT v FROM zzfx_ids WHERE k='owner_a');
  v_owner_b uuid := (SELECT v FROM zzfx_ids WHERE k='owner_b');
  v_gerente_a uuid := (SELECT v FROM zzfx_ids WHERE k='gerente_a');
  v_outro_membro_a uuid := (SELECT v FROM zzfx_ids WHERE k='outro_membro_a');
  v_vitima uuid := (SELECT v FROM zzfx_ids WHERE k='vitima_qualquer');
  v_gerente_level_a uuid;
BEGIN
  -- 5 usuários sintéticos de auth.users. owner_a/owner_b marcados como
  -- 'professional' pra simular o cadastro real de uma dona nova (igual o
  -- fluxo real: handle_new_user + grant_admin_on_new_user disparam no
  -- INSERT de auth.users — mas aqui inserimos user_roles direto, como
  -- postgres, pra não depender da trigger de auth.users dentro do teste).
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  SELECT u.v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz-fixture-'||u.v||'@invalid.test', '', now(), now(), now(), '{}', '{}'::jsonb
  FROM zzfx_ids u;

  -- owner_a e owner_b ficam admin — inserir em user_roles aqui (como
  -- postgres, bypassando RLS) dispara de verdade
  -- on_user_roles_seed_access_levels/on_user_roles_seed_system_automations,
  -- semeando Recepcionista/Profissional/Gerente pra cada uma (caminho real).
  INSERT INTO public.user_roles (user_id, role) VALUES (v_owner_a, 'admin');
  INSERT INTO public.user_roles (user_id, role) VALUES (v_owner_b, 'admin');

  SELECT id INTO v_gerente_level_a FROM public.access_levels WHERE owner_id = v_owner_a AND name = 'Gerente';

  -- gerente_a: colaboradora ATIVA da empresa A, nível Gerente (team/edit=true
  -- pela semente padrão — acesso total, ver seed_default_access_levels).
  INSERT INTO public.team_members (owner_id, user_id, access_level_id, status, full_name)
  VALUES (v_owner_a, v_gerente_a, v_gerente_level_a, 'active', 'ZZFX_GerenteA');

  -- outro_membro_a: segunda colaboradora da empresa A, nível Gerente também
  -- (só pra ter outro access_level_id possível de atribuir no teste de
  -- não-regressão — o valor exato do nível não importa pro teste, só que
  -- muda) — some em 'active'.
  INSERT INTO public.team_members (owner_id, user_id, access_level_id, status, full_name)
  VALUES (v_owner_a, v_outro_membro_a, v_gerente_level_a, 'active', 'ZZFX_OutroMembroA');
END $setup$;

DO $sentinel$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM auth.users WHERE email LIKE 'zz-fixture-%@invalid.test';
  IF n <> 5 THEN RAISE EXCEPTION 'SENTINELA: esperado 5, achei %', n; END IF;
END $sentinel$;

CREATE TEMP TABLE zzfx_results (caso text PRIMARY KEY, esperado text, obtido text, sqlstate_obtido text, passou boolean) ON COMMIT DROP;

DO $grant$
DECLARE v_schema text := (SELECT pg_my_temp_schema()::regnamespace::text);
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %s TO anon, authenticated', v_schema);
  EXECUTE format('GRANT ALL ON %s.zzfx_results, %s.zzfx_ids TO anon, authenticated', v_schema, v_schema);
END $grant$;

-- ===================== SEÇÃO 1 — ANTES (estado atual, bug presente) =====================
DO $antes$
DECLARE
  v_owner_a uuid := (SELECT v FROM zzfx_ids WHERE k='owner_a');
  v_owner_b uuid := (SELECT v FROM zzfx_ids WHERE k='owner_b');
  v_gerente_a uuid := (SELECT v FROM zzfx_ids WHERE k='gerente_a');
  v_outro_membro_a uuid := (SELECT v FROM zzfx_ids WHERE k='outro_membro_a');
  v_vitima uuid := (SELECT v FROM zzfx_ids WHERE k='vitima_qualquer');
  v_gerente_level_a uuid := (SELECT id FROM public.access_levels WHERE owner_id = v_owner_a AND name = 'Gerente');
  v_recepcionista_level_a uuid := (SELECT id FROM public.access_levels WHERE owner_id = v_owner_a AND name = 'Recepcionista');
  v_cnt int; v_state text;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  -- B1 (S1-01): owner_a (admin de A) consegue LER a linha de user_roles de
  -- owner_b (dona de uma empresa totalmente diferente) — não deveria.
  PERFORM set_config('request.jwt.claim.sub', v_owner_a::text, true);
  SELECT count(*) INTO v_cnt FROM public.user_roles WHERE user_id = v_owner_b;
  INSERT INTO zzfx_results VALUES ('B1_admin_a_le_role_de_b', 've=1 (BUG S1-01)', format('ve=%s', v_cnt), NULL, v_cnt = 1);

  -- B2 (S1-01): owner_a consegue INSERIR uma linha dando 'admin' pra um
  -- user_id qualquer (vitima_qualquer), sem relação nenhuma com a conta dela.
  BEGIN
    INSERT INTO public.user_roles (user_id, role) VALUES (v_vitima, 'admin');
    INSERT INTO zzfx_results VALUES ('B2_admin_a_insere_admin_pra_vitima', 'PERMITIDO (BUG S1-01)', 'PERMITIDO (BUG S1-01)', NULL, true);
    DELETE FROM public.user_roles WHERE user_id = v_vitima AND role = 'admin'; -- limpa pro próximo caso, mesma transação
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('B2_admin_a_insere_admin_pra_vitima', 'PERMITIDO (BUG S1-01)', 'negado:'||v_state, v_state, false);
  END;

  -- B3 (S1-01): owner_a consegue ATUALIZAR/APAGAR a linha de owner_b.
  BEGIN
    DELETE FROM public.user_roles WHERE user_id = v_owner_b;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('B3_admin_a_apaga_role_de_b', 'apaga=1 (BUG S1-01)', format('apaga=%s', v_cnt), NULL, v_cnt = 1);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('B3_admin_a_apaga_role_de_b', 'apaga=1 (BUG S1-01)', 'negado:'||v_state, v_state, false);
  END;
  -- repõe a linha de owner_b pro resto da suíte (mesma transação, como postgres via RESET ROLE depois)

  -- B4 (S2-03): gerente_a (permissão delegada 'team'/'edit') consegue mudar o
  -- PRÓPRIO access_level_id pra um valor DIFERENTE do atual (Gerente ->
  -- Recepcionista, pra garantir que o guard "IS DISTINCT FROM" do trigger
  -- realmente dispara a checagem de permissão, não um no-op) — demonstra que
  -- ela controla unilateralmente o próprio nível de acesso usando uma
  -- permissão pensada pra administrar OUTRAS pessoas.
  PERFORM set_config('request.jwt.claim.sub', v_gerente_a::text, true);
  BEGIN
    UPDATE public.team_members SET access_level_id = v_recepcionista_level_a
      WHERE owner_id = v_owner_a AND user_id = v_gerente_a;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('B4_gerente_a_auto_promove', 'altera=1 (BUG S2-03)', format('altera=%s', v_cnt), NULL, v_cnt = 1);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('B4_gerente_a_auto_promove', 'altera=1 (BUG S2-03)', 'negado:'||v_state, v_state, false);
  END;
  -- restaura gerente_a pro nível Gerente (como a dona, ramo sempre permitido
  -- do trigger — intocado) antes de seguir pro resto da suíte, pra cada
  -- cenário seguinte partir de um estado conhecido.
  PERFORM set_config('request.jwt.claim.sub', v_owner_a::text, true);
  UPDATE public.team_members SET access_level_id = v_gerente_level_a
    WHERE owner_id = v_owner_a AND user_id = v_gerente_a;
  PERFORM set_config('request.jwt.claim.sub', v_gerente_a::text, true);

  -- B5 (achado complementar, não é bug): gerente_a tentando editar o nível
  -- de OUTRA colaboradora (outro_membro_a) já dava altera=0 ANTES do fix —
  -- team_members não tem (e nunca teve) nenhuma policy RLS que deixe uma
  -- colaboradora dar UPDATE na linha de OUTRA colaboradora via permissão
  -- delegada (só team_members_owner_all e team_members_self_update existem
  -- hoje); o ramo staff_can(...) do trigger só era alcançável pra
  -- auto-alvo. Registrado aqui só pra provar, por comparação com A6 (mesmo
  -- cenário DEPOIS do fix), que o fix não muda esse resultado — não existia
  -- capacidade legítima nenhuma sendo removida.
  BEGIN
    UPDATE public.team_members SET access_level_id = v_gerente_level_a
      WHERE owner_id = v_owner_a AND user_id = v_outro_membro_a;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('B5_gerente_a_edita_outro_membro_antes', 'altera=0 (sem policy RLS p/ isso)', format('altera=%s', v_cnt), NULL, v_cnt = 0);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('B5_gerente_a_edita_outro_membro_antes', 'altera=0 (sem policy RLS p/ isso)', 'negado:'||v_state, v_state, true);
  END;

  RESET ROLE;
  -- repõe owner_b caso B3 tenha apagado de verdade (idempotente pro resto da suíte)
  INSERT INTO public.user_roles (user_id, role)
    SELECT v_owner_b, 'admin' WHERE NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_owner_b);
END $antes$;

-- ===================== SEÇÃO 2 — aplica a migration (mesma transação) =====================
DROP POLICY IF EXISTS user_roles_admin_all ON public.user_roles;
REVOKE ALL ON public.user_roles FROM anon, PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.user_roles FROM authenticated;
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

-- ===================== SEÇÃO 3 — DEPOIS (bug fechado + não-regressão) =====================
DO $depois$
DECLARE
  v_owner_a uuid := (SELECT v FROM zzfx_ids WHERE k='owner_a');
  v_owner_b uuid := (SELECT v FROM zzfx_ids WHERE k='owner_b');
  v_gerente_a uuid := (SELECT v FROM zzfx_ids WHERE k='gerente_a');
  v_outro_membro_a uuid := (SELECT v FROM zzfx_ids WHERE k='outro_membro_a');
  v_vitima uuid := (SELECT v FROM zzfx_ids WHERE k='vitima_qualquer');
  v_gerente_level_a uuid := (SELECT id FROM public.access_levels WHERE owner_id = v_owner_a AND name = 'Gerente');
  v_recepcionista_level_a uuid := (SELECT id FROM public.access_levels WHERE owner_id = v_owner_a AND name = 'Recepcionista');
  v_cnt int; v_state text;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  -- A1 (fecha S1-01): owner_a NÃO vê mais a linha de owner_b.
  PERFORM set_config('request.jwt.claim.sub', v_owner_a::text, true);
  SELECT count(*) INTO v_cnt FROM public.user_roles WHERE user_id = v_owner_b;
  INSERT INTO zzfx_results VALUES ('A1_admin_a_nao_le_role_de_b', 've=0', format('ve=%s', v_cnt), NULL, v_cnt = 0);

  -- A2 (fecha S1-01): owner_a NÃO consegue mais inserir admin pra vítima.
  BEGIN
    INSERT INTO public.user_roles (user_id, role) VALUES (v_vitima, 'admin');
    INSERT INTO zzfx_results VALUES ('A2_admin_a_nao_insere_admin_pra_vitima', 'erro 42501', 'PERMITIDO (AINDA BUG!)', NULL, false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('A2_admin_a_nao_insere_admin_pra_vitima', 'erro 42501', 'erro:'||v_state, v_state, v_state = '42501');
  END;

  -- A3 (fecha S1-01): owner_a NÃO consegue mais apagar a linha de owner_b.
  BEGIN
    DELETE FROM public.user_roles WHERE user_id = v_owner_b;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('A3_admin_a_nao_apaga_role_de_b', 'apaga=0', format('apaga=%s', v_cnt), NULL, v_cnt = 0);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('A3_admin_a_nao_apaga_role_de_b', 'apaga=0', 'erro:'||v_state, v_state, true);
  END;

  -- A4 (não-regressão): cada dona ainda lê a PRÓPRIA linha de user_roles.
  SELECT count(*) INTO v_cnt FROM public.user_roles WHERE user_id = v_owner_a;
  INSERT INTO zzfx_results VALUES ('A4a_admin_a_le_propria_role', 've=1', format('ve=%s', v_cnt), NULL, v_cnt = 1);
  PERFORM set_config('request.jwt.claim.sub', v_owner_b::text, true);
  SELECT count(*) INTO v_cnt FROM public.user_roles WHERE user_id = v_owner_b;
  INSERT INTO zzfx_results VALUES ('A4b_admin_b_le_propria_role', 've=1', format('ve=%s', v_cnt), NULL, v_cnt = 1);

  -- A5 (fecha S2-03): gerente_a NÃO consegue mais auto-promover (mudar o
  -- próprio access_level_id), mesmo tendo 'team'/'edit' delegado.
  PERFORM set_config('request.jwt.claim.sub', v_gerente_a::text, true);
  BEGIN
    UPDATE public.team_members SET access_level_id = v_recepcionista_level_a
      WHERE owner_id = v_owner_a AND user_id = v_gerente_a;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('A5_gerente_a_nao_auto_promove', 'erro permissão', format('PERMITIDO (altera=%s, AINDA BUG!)', v_cnt), NULL, false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('A5_gerente_a_nao_auto_promove', 'erro permissão', 'negado:'||v_state, v_state, true);
  END;

  -- A6 (não-regressão, par de B5): mesmo cenário de B5 DEPOIS do fix — ainda
  -- altera=0, pelo mesmo motivo de sempre (RLS de team_members nunca deixou
  -- uma colaboradora atualizar a linha de OUTRA via permissão delegada; só
  -- owner_all e self_update existem). Prova que o fix não retirou nenhuma
  -- capacidade que já existisse de verdade.
  BEGIN
    UPDATE public.team_members SET access_level_id = v_recepcionista_level_a
      WHERE owner_id = v_owner_a AND user_id = v_outro_membro_a;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('A6_gerente_a_edita_outro_membro_depois', 'altera=0 (igual antes, B5)', format('altera=%s', v_cnt), NULL, v_cnt = 0);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('A6_gerente_a_edita_outro_membro_depois', 'altera=0 (igual antes, B5)', 'negado:'||v_state, v_state, true);
  END;

  -- A7 (não-regressão): a própria dona (owner_a) sempre pode mudar o
  -- access_level_id de qualquer colaboradora sua — ramo intocado pelo fix.
  PERFORM set_config('request.jwt.claim.sub', v_owner_a::text, true);
  BEGIN
    UPDATE public.team_members SET access_level_id = v_gerente_level_a
      WHERE owner_id = v_owner_a AND user_id = v_outro_membro_a;
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    INSERT INTO zzfx_results VALUES ('A7_dona_sempre_pode_editar_equipe', 'altera=1', format('altera=%s', v_cnt), NULL, v_cnt = 1);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('A7_dona_sempre_pode_editar_equipe', 'altera=1', 'negado:'||v_state, v_state, false);
  END;

  RESET ROLE;
END $depois$;

SELECT caso, esperado, obtido, sqlstate_obtido, passou FROM zzfx_results ORDER BY caso;

ROLLBACK;
