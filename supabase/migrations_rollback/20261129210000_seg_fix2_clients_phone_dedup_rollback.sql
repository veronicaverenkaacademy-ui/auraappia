-- Rollback de 20261129210000_seg_fix2_clients_phone_dedup.sql — restaura o
-- estado anterior: sem a trava de telefone duplicado por empresa.
-- ATENÇÃO: reabre S6-01 (clientes duplicadas pelo mesmo telefone voltam a
-- ser possíveis) — só usar em caso de reversão de emergência desta fase.
-- Ordem: índice (depende da coluna) → coluna (depende da função via a
-- expressão GENERATED) → função.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

DROP INDEX IF EXISTS public.clients_owner_phone_canonical_unique_idx;

ALTER TABLE public.clients
  DROP COLUMN IF EXISTS phone_canonical;

DROP FUNCTION IF EXISTS public.normalize_phone_br(text);

NOTIFY pgrst, 'reload schema';

COMMIT;
