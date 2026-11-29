-- FASE SEG-FIX-2 — suíte da trava rígida de telefone duplicado em
-- public.clients (S6-01/S6-02). Padrão ZZFX_ já usado nas demais suítes
-- deste repositório — fixtures sintéticas com e-mail
-- zz-fixture-...@invalid.test (sentinela), tudo dentro de uma única
-- transação terminada em ROLLBACK, nada persiste.
--
-- Aplica a migration 20261129210000_seg_fix2_clients_phone_dedup.sql por
-- dentro desta mesma transação (não a migration real aplicada em
-- produção) — EXCETO que o teste do item "migração aborta se pré-existir
-- duplicata" roda DELIBERADAMENTE ENTRE a criação da função e a criação do
-- índice (mesma ordem da migration de verdade), pra provar o bloco de
-- pré-checagem de verdade, sem precisar desfazer o índice depois.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TEMP TABLE zzfx_results (caso text PRIMARY KEY, esperado text, obtido text, sqlstate_obtido text, passou boolean) ON COMMIT DROP;

-- ===================== SEÇÃO A — aplica a função canônica =====================
CREATE OR REPLACE FUNCTION public.normalize_phone_br(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path TO 'public'
AS $function$
DECLARE
  had_plus boolean; digits text; rest text; is_br boolean := false;
  ddd text; number_part text; first_digit text;
BEGIN
  had_plus := left(btrim(raw), 1) = '+';
  digits := regexp_replace(raw, '\D', '', 'g');
  IF digits = '' THEN RETURN ''; END IF;
  digits := regexp_replace(digits, '^0+', '');
  IF digits = '' THEN RETURN ''; END IF;
  IF left(digits, 2) = '55' THEN
    rest := substring(digits FROM 3);
    IF length(rest) = 10 OR length(rest) = 11 THEN digits := rest; is_br := true; END IF;
  END IF;
  IF NOT is_br AND NOT had_plus AND (length(digits) = 10 OR length(digits) = 11) THEN is_br := true; END IF;
  IF NOT is_br THEN RETURN '+' || digits; END IF;
  IF length(digits) = 10 THEN
    ddd := substring(digits FROM 1 FOR 2);
    number_part := substring(digits FROM 3);
    first_digit := substring(number_part FROM 1 FOR 1);
    IF first_digit >= '6' AND first_digit <= '9' THEN digits := ddd || '9' || number_part; END IF;
  END IF;
  RETURN '+55' || digits;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.normalize_phone_br(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_phone_br(text) TO authenticated, service_role;

-- ===================== CASO 8 — migração aborta se pré-existir duplicata =====================
-- Entre criar a função e criar o índice (mesma ordem da migration de
-- verdade) — insere uma duplicata sintética (sem índice ainda, então o
-- INSERT em si não é bloqueado) e roda o MESMO bloco de pré-checagem da
-- migration. O bloco EXCEPTION do plpgsql desfaz sozinho (subtransação
-- implícita) tanto o usuário/linhas sintéticas quanto a pré-checagem
-- fracassada — não precisa de SAVEPOINT manual.
DO $caso8$
DECLARE
  v_owner uuid := gen_random_uuid();
  v_groups int;
  v_obtido text;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  VALUES (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'zz-fixture-'||v_owner||'@invalid.test', '', now(), now(), now(), '{}', '{}'::jsonb);
  INSERT INTO public.clients (owner_id, full_name, phone) VALUES
    (v_owner, 'ZZFX_AbortDup1', '(11) 98765-4321'),
    (v_owner, 'ZZFX_AbortDup2', '11987654321');

  SELECT count(*) INTO v_groups FROM (
    SELECT owner_id, public.normalize_phone_br(phone) AS canon
    FROM public.clients
    WHERE phone IS NOT NULL AND phone <> ''
    GROUP BY owner_id, public.normalize_phone_br(phone)
    HAVING count(*) > 1 AND public.normalize_phone_br(phone) <> ''
  ) dup;
  IF v_groups > 0 THEN
    RAISE EXCEPTION
      'SEG-FIX-2: % grupo(s) de clientes já duplicadas pelo telefone canônico (mesma empresa) foram encontrados — migração abortada ANTES de criar o índice único.',
      v_groups;
  END IF;

  -- se chegou aqui, a pré-checagem NÃO detectou a duplicata sintética — bug.
  v_obtido := 'NÃO ABORTOU (BUG!)';
  INSERT INTO zzfx_results VALUES ('caso8_migracao_aborta_duplicata_preexistente', 'RAISE EXCEPTION (aborta)', v_obtido, NULL, false);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO zzfx_results VALUES ('caso8_migracao_aborta_duplicata_preexistente', 'RAISE EXCEPTION (aborta)', 'abortou: '||SQLERRM, SQLSTATE, true);
END;
$caso8$;

-- ===================== SEÇÃO B — resto da migration (coluna + índice) =====================
-- A pré-checagem de verdade roda aqui de novo, contra o banco real (sem a
-- duplicata sintética do caso 8, que o EXCEPTION acima já desfez) — deve
-- passar sem abortar.
DO $precheck_real$
DECLARE v_groups int;
BEGIN
  SELECT count(*) INTO v_groups FROM (
    SELECT owner_id, public.normalize_phone_br(phone) AS canon
    FROM public.clients
    WHERE phone IS NOT NULL AND phone <> ''
    GROUP BY owner_id, public.normalize_phone_br(phone)
    HAVING count(*) > 1 AND public.normalize_phone_br(phone) <> ''
  ) dup;
  IF v_groups > 0 THEN
    RAISE EXCEPTION 'SEG-FIX-2: pré-checagem real encontrou % grupo(s) duplicados — não deveria, o banco real está limpo hoje (0 clientes).', v_groups;
  END IF;
END;
$precheck_real$;

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS phone_canonical text GENERATED ALWAYS AS (public.normalize_phone_br(phone)) STORED;

CREATE UNIQUE INDEX IF NOT EXISTS clients_owner_phone_canonical_unique_idx
  ON public.clients (owner_id, phone_canonical)
  WHERE phone_canonical IS NOT NULL AND phone_canonical <> '';

NOTIFY pgrst, 'reload schema';

-- ===================== FIXTURES — 2 estúdios sintéticos A e B =====================
CREATE TEMP TABLE zzfx_ids (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
INSERT INTO zzfx_ids (k, v) VALUES ('owner_a', gen_random_uuid()), ('owner_b', gen_random_uuid());

DO $setup$
DECLARE
  v_owner_a uuid := (SELECT v FROM zzfx_ids WHERE k='owner_a');
  v_owner_b uuid := (SELECT v FROM zzfx_ids WHERE k='owner_b');
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  SELECT u.v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz-fixture-'||u.v||'@invalid.test', '', now(), now(), now(), '{}', '{}'::jsonb
  FROM zzfx_ids u;
END $setup$;

DO $grant$
DECLARE v_schema text := (SELECT pg_my_temp_schema()::regnamespace::text);
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %s TO authenticated', v_schema);
  EXECUTE format('GRANT ALL ON %s.zzfx_results, %s.zzfx_ids TO authenticated', v_schema, v_schema);
END $grant$;

-- ===================== CASOS 1-7 (como postgres — testam o CONSTRAINT em si, independente de RLS) =====================
DO $casos$
DECLARE
  v_owner_a uuid := (SELECT v FROM zzfx_ids WHERE k='owner_a');
  v_owner_b uuid := (SELECT v FROM zzfx_ids WHERE k='owner_b');
  v_state text;
  v_cnt int;
BEGIN
  -- CASO 1: mesma pessoa, formatos diferentes, MESMO estúdio — 2º INSERT falha com 23505.
  INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_a, 'ZZFX_Caso1_V1', '(11) 98765-4321');
  BEGIN
    INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_a, 'ZZFX_Caso1_V2', '11987654321');
    INSERT INTO zzfx_results VALUES ('caso1_mesma_pessoa_formatos_diferentes_mesmo_estudio', 'erro 23505', 'PERMITIDO (BUG!)', NULL, false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso1_mesma_pessoa_formatos_diferentes_mesmo_estudio', 'erro 23505', 'erro:'||v_state, v_state, v_state = '23505');
  END;

  -- CASO 2: MESMO telefone canônico, estúdios DIFERENTES — permitido.
  BEGIN
    INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_b, 'ZZFX_Caso2', '11987654321');
    INSERT INTO zzfx_results VALUES ('caso2_mesmo_telefone_estudios_diferentes_permitido', 'permitido', 'permitido', NULL, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso2_mesmo_telefone_estudios_diferentes_permitido', 'permitido', 'erro:'||v_state, v_state, false);
  END;

  -- CASO 3: UPDATE pra um telefone canônico que já existe no mesmo estúdio — falha.
  INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_a, 'ZZFX_Caso3_Alvo', '(21) 3000-1111');
  BEGIN
    UPDATE public.clients SET phone = '11987654321' WHERE owner_id = v_owner_a AND full_name = 'ZZFX_Caso3_Alvo';
    INSERT INTO zzfx_results VALUES ('caso3_update_para_telefone_existente_falha', 'erro 23505', 'PERMITIDO (BUG!)', NULL, false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso3_update_para_telefone_existente_falha', 'erro 23505', 'erro:'||v_state, v_state, v_state = '23505');
  END;

  -- CASO 4: várias linhas SEM telefone (NULL e '') no mesmo estúdio — permitido, nunca colide.
  BEGIN
    INSERT INTO public.clients (owner_id, full_name, phone) VALUES
      (v_owner_a, 'ZZFX_Caso4_Null1', NULL),
      (v_owner_a, 'ZZFX_Caso4_Null2', NULL),
      (v_owner_a, 'ZZFX_Caso4_Vazio1', ''),
      (v_owner_a, 'ZZFX_Caso4_Vazio2', '');
    SELECT count(*) INTO v_cnt FROM public.clients
      WHERE owner_id = v_owner_a AND full_name LIKE 'ZZFX_Caso4_%';
    INSERT INTO zzfx_results VALUES ('caso4_linhas_anonimizadas_sem_telefone_convivem', '4 linhas', format('%s linhas', v_cnt), NULL, v_cnt = 4);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso4_linhas_anonimizadas_sem_telefone_convivem', '4 linhas', 'erro:'||v_state, v_state, false);
  END;

  -- CASO 5: 8 (sem o 9º dígito) vs 9 dígitos equivalentes — colidem (mesmo canônico).
  -- DDD 21, número "87654321" (8 dígitos, 1º dígito '8' => celular antigo).
  INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_a, 'ZZFX_Caso5_V1', '2187654321');
  BEGIN
    INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_a, 'ZZFX_Caso5_V2', '21987654321');
    INSERT INTO zzfx_results VALUES ('caso5_oito_vs_nove_digitos_colidem', 'erro 23505', 'PERMITIDO (BUG!)', NULL, false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso5_oito_vs_nove_digitos_colidem', 'erro 23505', 'erro:'||v_state, v_state, v_state = '23505');
  END;

  -- CASO 6: fixo (DDD 31, "30001111") e celular (DDD 31, "991112222") do MESMO DDD — nunca colidem.
  BEGIN
    INSERT INTO public.clients (owner_id, full_name, phone) VALUES
      (v_owner_a, 'ZZFX_Caso6_Fixo', '(31) 3000-1111'),
      (v_owner_a, 'ZZFX_Caso6_Celular', '(31) 99111-2222');
    INSERT INTO zzfx_results VALUES ('caso6_fixo_e_celular_mesmo_ddd_nao_colidem', 'permitido (2 linhas)', 'permitido', NULL, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso6_fixo_e_celular_mesmo_ddd_nao_colidem', 'permitido (2 linhas)', 'erro:'||v_state, v_state, false);
  END;

  -- CASO 7: internacional (+1, não-BR) nunca colide com nenhum canônico BR já usado no mesmo estúdio.
  BEGIN
    INSERT INTO public.clients (owner_id, full_name, phone) VALUES (v_owner_a, 'ZZFX_Caso7_Internacional', '+1 415 555 0100');
    INSERT INTO zzfx_results VALUES ('caso7_internacional_nao_colide_com_br', 'permitido', 'permitido', NULL, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    INSERT INTO zzfx_results VALUES ('caso7_internacional_nao_colide_com_br', 'permitido', 'erro:'||v_state, v_state, false);
  END;
END;
$casos$;

-- ===================== CASO 9 — RLS inalterada (A não vê clientes de B) =====================
DO $rls$
DECLARE
  v_owner_a uuid := (SELECT v FROM zzfx_ids WHERE k='owner_a');
  v_owner_b uuid := (SELECT v FROM zzfx_ids WHERE k='owner_b');
  v_cnt_a int;
  v_cnt_b_vista_por_a int;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_owner_a::text, true);

  SELECT count(*) INTO v_cnt_a FROM public.clients WHERE owner_id = v_owner_a;
  SELECT count(*) INTO v_cnt_b_vista_por_a FROM public.clients WHERE owner_id = v_owner_b;

  RESET ROLE;
  INSERT INTO zzfx_results VALUES (
    'caso9_rls_inalterada_a_nao_ve_clientes_de_b',
    'A ve as proprias (>0), B=0 pra A',
    format('A_ve_proprias=%s, A_ve_de_B=%s', v_cnt_a, v_cnt_b_vista_por_a),
    NULL,
    v_cnt_a > 0 AND v_cnt_b_vista_por_a = 0
  );
END;
$rls$;

SELECT caso, esperado, obtido, sqlstate_obtido, passou FROM zzfx_results ORDER BY caso;

ROLLBACK;
