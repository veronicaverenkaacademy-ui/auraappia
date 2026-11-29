-- FASE SEG-FIX-2 — fecha S6-01 (achado da auditoria FASE SEG-1): "clients"
-- nunca teve nenhuma restrição contra duas linhas com o mesmo telefone na
-- mesma empresa (owner_id) — só existe clients_owner_user_unique_idx, que é
-- sobre (owner_id, user_id), não sobre telefone. Qualquer variação de
-- formatação (com/sem o 9º dígito do celular, com/sem zero à esquerda,
-- com/sem +55) virava uma cliente "diferente" pro banco, mesmo sendo a
-- mesma pessoa.
--
-- DECISÃO DA DONA (2026-11-29): TRAVA RÍGIDA — no mesmo estúdio (owner_id),
-- duas clientes NUNCA podem ter o mesmo telefone (considerando variações de
-- formato). Entre estúdios diferentes o mesmo telefone continua permitido
-- (podem ser pessoas diferentes, ou a mesma pessoa cliente de dois
-- estúdios — cada linha de `clients` já é por estúdio).
--
-- Por que uma função NOVA (normalize_phone_br) e não reaproveitar nenhuma
-- normalização existente: o telefone já gravado em `clients.phone` passa
-- por normalizePhoneBR (src/lib/phone.ts) antes de chegar aqui, mas essa
-- função só remove não-dígitos e prefixa +55 — NUNCA tratou o 9º dígito
-- (DDD + 8 dígitos vs DDD + 9) nem zero à esquerda, exatamente por ser usada
-- também no envio de WhatsApp/OTP, onde mudar esse comportamento teria
-- efeito colateral fora do escopo desta fase. normalize_phone_br (este
-- arquivo) e canonicalPhoneBR (src/lib/phone.ts, função TS espelhada byte a
-- byte — ver tests/phone-canonical.test.ts e o teste de paridade SQL×TS)
-- resolvem só a pergunta "são o mesmo número?", sem gravar nada reformatado
-- em lugar nenhum — phone_canonical é uma coluna GERADA (nunca escrita à
-- mão), e o `phone` original nunca é alterado por esta migration.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

-- ===== SEÇÃO A — função canônica (mesma lógica de canonicalPhoneBR em
-- src/lib/phone.ts; qualquer mudança num lado tem que ser espelhada no
-- outro — ver o teste de paridade) =====
-- IMMUTABLE: depende só do argumento, nunca consulta o banco ou relógio —
-- condição pra poder ser usada numa coluna GERADA/índice. STRICT: entrada
-- NULL devolve NULL sem rodar o corpo (phone_canonical fica NULL quando
-- phone é NULL, excluído pelo índice parcial abaixo do mesmo jeito que uma
-- string vazia). search_path fixo por segurança (função roda com o
-- privilégio de quem grava a linha, nunca SECURITY DEFINER — não precisa,
-- só manipula o texto recebido, nunca lê nem grava tabela).
CREATE OR REPLACE FUNCTION public.normalize_phone_br(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path TO 'public'
AS $function$
DECLARE
  had_plus boolean;
  digits text;
  rest text;
  is_br boolean := false;
  ddd text;
  number_part text;
  first_digit text;
BEGIN
  had_plus := left(btrim(raw), 1) = '+';
  digits := regexp_replace(raw, '\D', '', 'g');
  IF digits = '' THEN
    RETURN '';
  END IF;

  -- zero(s) à esquerda (formato de discagem interurbana "0 + DDD + número").
  -- NÃO tenta remover código de operadora (ex. "041") — ambíguo demais pra
  -- ser seguro sem mais contexto; fica de fora de propósito.
  digits := regexp_replace(digits, '^0+', '');
  IF digits = '' THEN
    RETURN '';
  END IF;

  -- prefixo de país "55", só quando sobra um número BR de 10 ou 11 dígitos.
  IF left(digits, 2) = '55' THEN
    rest := substring(digits FROM 3);
    IF length(rest) = 10 OR length(rest) = 11 THEN
      digits := rest;
      is_br := true;
    END IF;
  END IF;

  -- Sem "+" na entrada e já com 10/11 dígitos: presume BR direto (sem
  -- precisar do prefixo 55). Com "+" sem bater com o 55 acima, NÃO presume
  -- BR — é assim que "+1 415 555 0100" (11 dígitos, americano) nunca ganha
  -- o 9º dígito nem o +55 por engano.
  IF NOT is_br AND NOT had_plus AND (length(digits) = 10 OR length(digits) = 11) THEN
    is_br := true;
  END IF;

  IF NOT is_br THEN
    RETURN '+' || digits;
  END IF;

  -- 10 dígitos = DDD + número de 8: celular antigo (1º dígito 6-9) ganha o
  -- 9º dígito; fixo (1º dígito 2-5) fica em 10 — por isso fixo e celular do
  -- mesmo DDD nunca colidem.
  IF length(digits) = 10 THEN
    ddd := substring(digits FROM 1 FOR 2);
    number_part := substring(digits FROM 3);
    first_digit := substring(number_part FROM 1 FOR 1);
    IF first_digit >= '6' AND first_digit <= '9' THEN
      digits := ddd || '9' || number_part;
    END IF;
  END IF;

  RETURN '+55' || digits;
END;
$function$;

COMMENT ON FUNCTION public.normalize_phone_br(text) IS
  'FASE SEG-FIX-2 (S6-01): forma canônica de telefone BR, só pra decidir duplicidade de cliente por (owner_id, phone_canonical). Espelha src/lib/phone.ts:canonicalPhoneBR() — não confundir com normalizePhoneBR (TS), que continua gravando o telefone como grava hoje.';

-- Só quem grava em public.clients precisa rodar esta função (ela é avaliada
-- pra calcular phone_canonical a cada INSERT/UPDATE) — nunca PUBLIC/anon:
-- anon não tem nenhuma policy RLS que permita escrever em clients (só
-- authenticated tem; o que o navegador grava direto) e o portal da cliente
-- sempre grava via service_role (supabaseAdmin), nunca como anon.
REVOKE EXECUTE ON FUNCTION public.normalize_phone_br(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_phone_br(text) TO authenticated, service_role;

-- ===== SEÇÃO B — pré-checagem: aborta a migration (sem alterar nada) se já
-- existir alguma duplicata pelo canônico — condição de segurança pedida
-- explicitamente antes de criar o índice único. Hoje (2026-11-29) a tabela
-- está vazia, então isto é esperado passar sem fazer nada. =====
DO $precheck$
DECLARE
  v_groups int;
BEGIN
  SELECT count(*) INTO v_groups FROM (
    SELECT owner_id, public.normalize_phone_br(phone) AS canon
    FROM public.clients
    WHERE phone IS NOT NULL AND phone <> ''
    GROUP BY owner_id, public.normalize_phone_br(phone)
    HAVING count(*) > 1 AND public.normalize_phone_br(phone) <> ''
  ) dup;
  IF v_groups > 0 THEN
    RAISE EXCEPTION
      'SEG-FIX-2: % grupo(s) de clientes já duplicadas pelo telefone canônico (mesma empresa) foram encontrados — migração abortada ANTES de criar o índice único. Resolva as duplicatas manualmente (fundir ou apagar) e reaplique esta migration depois.',
      v_groups;
  END IF;
END;
$precheck$;

-- ===== SEÇÃO C — coluna gerada (nunca escrita à mão, sempre derivada de
-- phone) =====
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS phone_canonical text GENERATED ALWAYS AS (public.normalize_phone_br(phone)) STORED;

COMMENT ON COLUMN public.clients.phone_canonical IS
  'FASE SEG-FIX-2 (S6-01): forma canônica de phone (public.normalize_phone_br), gerada automaticamente — nunca gravada à mão. Base do índice único clients_owner_phone_canonical_unique_idx (trava rígida: mesmo telefone não pode repetir na mesma empresa). NULL/"" (sem telefone, inclusive linhas anonimizadas pela exclusão da cliente) fica de fora da trava.';

-- ===== SEÇÃO D — índice único (a trava rígida em si) =====
-- Parcial: phone_canonical NULL (clients.phone NULL) ou '' (clients.phone
-- vazio, inclusive linhas anonimizadas por erase_client_data — migration
-- 20261115140000_client_erasure.sql — que zera phone e user_id) nunca
-- entram na trava; podem existir quantas linhas sem telefone forem,
-- inclusive duas com phone_canonical = '' na mesma empresa.
CREATE UNIQUE INDEX IF NOT EXISTS clients_owner_phone_canonical_unique_idx
  ON public.clients (owner_id, phone_canonical)
  WHERE phone_canonical IS NOT NULL AND phone_canonical <> '';

COMMENT ON INDEX public.clients_owner_phone_canonical_unique_idx IS
  'FASE SEG-FIX-2 (S6-01): trava rígida — duas clientes da MESMA empresa (owner_id) nunca podem ter o mesmo telefone (variações de formato incluídas). Entre empresas diferentes o mesmo telefone continua permitido.';

NOTIFY pgrst, 'reload schema';

COMMIT;
