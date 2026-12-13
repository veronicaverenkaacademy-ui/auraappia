-- FASE SEG-FIX-3 — fecha o "admin automático" por metadata do navegador.
--
-- public.grant_admin_on_new_user() (AFTER INSERT em auth.users, SECURITY
-- DEFINER) concedia 'admin' em user_roles quando o auth.users recém-criado
-- nascia com raw_user_meta_data->>'user_type' = 'professional'. Esse
-- metadata é escrito PELO NAVEGADOR (supabase.auth.signInWithOtp
-- options.data, em src/routes/auth.tsx, caminho de telefone) — qualquer
-- chamador direto do SDK do Supabase (não só este app) podia se
-- autodeclarar profissional dessa forma, sem nenhuma checagem server-side.
-- Risco documentado desde a FASE AUTH-1 (ver comentário em
-- src/lib/claim-professional-role.server.ts), nunca corrigido por falta de
-- autorização pra mexer neste trigger até agora.
--
-- O caminho seguro já existe e é o único usado em produção hoje: Apple/Google
-- (e telefone, se religado) chamam claimProfessionalRole
-- (src/lib/claim-professional-role.functions.ts -> claimProfessionalRoleCore)
-- logo após a autenticação, com o userId vindo do JWT já validado — nunca de
-- um campo que o chamador escolhe — e recusando contas de portal de cliente
-- (app_metadata.aura_account_kind='client_portal'), colaboradoras
-- (team_members.user_id) e clientes de portal (clients.user_id). O guard de
-- _authenticated (beforeLoad) só exige uma linha em user_roles — não importa
-- se ela chegou pelo trigger ou pelo claim — então zerar o trigger não muda
-- em nada o fluxo real de cadastro.
--
-- ESTADO ANTES (conferido por leitura do repositório — supabase/migrations/
-- 20260803210000_grant_admin_professional_only.sql, nenhuma migração
-- posterior redefine esta função):
--   CREATE OR REPLACE FUNCTION public.grant_admin_on_new_user()
--   RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
--   BEGIN
--     IF NEW.raw_user_meta_data->>'user_type' = 'professional'
--        AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = NEW.id) THEN
--       INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'admin')
--         ON CONFLICT DO NOTHING;
--     END IF;
--     RETURN NEW;
--   END; $$;
-- Trigger (supabase/migrations/20260728020015_...sql, nunca redefinido
-- depois): on_auth_user_grant_admin, AFTER INSERT ON auth.users, FOR EACH ROW.
--
-- ATENÇÃO: a confirmação AO VIVO desta definição (pg_get_functiondef contra
-- produção) ficou bloqueada nesta sessão — banco de produção retornou
-- "503 database_paused" em toda tentativa de consulta. Esta migração só deve
-- ser aplicada depois de reconfirmar, em tempo real, que a definição viva
-- bate exatamente com a citada acima (ver checklist de aplicação do
-- relatório desta fase) — não reaproveitar este comentário como prova.
--
-- Esta migração NÃO remove a função nem o trigger (evita quebrar
-- dependências) — só troca o corpo da função por um no-op seguro
-- (RETURN NEW, sem nenhuma concessão de papel baseada em metadata).
-- Mesma assinatura, mesmo SECURITY DEFINER, mesmo SET search_path = public.
-- Idempotente (CREATE OR REPLACE). Nenhum DROP de tabela/dado.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

CREATE OR REPLACE FUNCTION public.grant_admin_on_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- FASE SEG-FIX-3: a concessão de papel baseada em metadata do navegador
  -- (raw_user_meta_data->>'user_type') foi desligada — user_metadata é
  -- escrito pelo próprio cliente e nunca deveria decidir um papel
  -- privilegiado. A concessão de 'admin' agora é EXCLUSIVAMENTE server-side,
  -- via claimProfessionalRoleCore (src/lib/claim-professional-role.server.ts),
  -- que usa o userId do JWT já validado e consulta app_metadata (gravável só
  -- pela Admin API) pra recusar contas de portal/colaboradora. O trigger e a
  -- função continuam existindo (não removidos, pra não quebrar dependências
  -- de auth.users), mas este corpo nunca mais insere nada em user_roles.
  RETURN NEW;
END; $$;

COMMENT ON FUNCTION public.grant_admin_on_new_user() IS
  'FASE SEG-FIX-3: no-op proposital — a concessão do papel admin saiu deste trigger (metadata do navegador, inseguro) e passou a ser exclusiva de claimProfessionalRoleCore (server-side, userId do JWT validado). Função/trigger mantidos por compatibilidade com auth.users, nunca removidos.';

NOTIFY pgrst, 'reload schema';

COMMIT;
