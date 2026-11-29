// Núcleo testável de linkClientAccount, separado de clientPortal.functions.ts
// (que importa createServerFn/@tanstack e o middleware de auth por alias
// "@/...", inviável de importar direto num `node --test` sem bundler) — só
// imports relativos aqui, mesmo padrão já usado pelos outros arquivos
// *.server.ts testáveis deste projeto (ex.: central-reminder-scheduler.server.ts).
import { LOGIN_STEP, failWithSupportCode } from "./login-support-code.server.ts";
import { canonicalPhoneBR } from "./phone.ts";

type SupabaseAdmin = Awaited<
  typeof import("../integrations/supabase/client.server")
>["supabaseAdmin"];

export type ClientRow = {
  id: string;
  owner_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  birthday: string | null;
  cpf: string | null;
};

export type LinkInputData = {
  owner_id: string;
  full_name?: string;
  email?: string;
  birthday?: string;
  cpf?: string;
  how_found?: string;
  accepted_terms?: boolean;
};

export type LinkClientAccountDeps = {
  /** Encapsula a Auth admin API (getUserById) — isolada pra ser testável com
   * um dublê, sem precisar simular `.auth.admin.*` no banco fake. Devolve
   * null quando não for possível confirmar o telefone (conta inexistente,
   * erro da Auth API, ou usuária sem telefone). */
  getPhoneForUser: (userId: string) => Promise<string | null>;
};

// Item 1.6 da FASE G6.2-E: nunca repassar `error.message` do PostgREST/banco
// pro toast da cliente (é assim que o erro técnico "JSON object requested,
// multiple (or no) rows returned" chegava crua na tela). Detalhe completo só
// no console do servidor, sem telefone/código. Item 1.1 da FASE G6.2-F: toda
// falha deste passo ("vincular cliente") leva o mesmo código de suporte L07.
const GENERIC_FAIL_MSG = "Não foi possível concluir agora. Tente de novo em instantes.";

function failInternal(_context: string, error: unknown): never {
  failWithSupportCode(GENERIC_FAIL_MSG, LOGIN_STEP.CLIENT_LINK, error);
}

/**
 * Registra (sem telefone, nome ou qualquer PII) que havia mais de uma linha
 * de `clients` batendo com o mesmo critério — pra a dona decidir a limpeza
 * depois, sem que este código decida apagar ou unir nada por conta própria.
 */
async function logDuplicateClients(
  supabaseAdmin: SupabaseAdmin,
  ownerId: string,
  scope: "vinculada_ao_mesmo_usuario" | "orfa_mesmo_telefone",
  count: number,
  chosenClientId: string,
): Promise<void> {
  await supabaseAdmin.from("audit_log").insert({
    owner_id: ownerId,
    action: "client_duplicate_detected",
    resource: "client",
    resource_id: chosenClientId,
    details: { scope, count } as never,
  } as never);
}

/**
 * FASE SEG-FIX-2 (S6-01): registra (sem telefone) que o telefone verificado
 * já pertence, nesta empresa, a uma linha de `clients` vinculada a OUTRA
 * conta — nunca "rouba" o cadastro pra esta sessão; só deixa rastro pra a
 * dona investigar (pode ser um número reaproveitado por outra pessoa, ou um
 * vínculo manual incorreto).
 */
async function logPhoneBelongsToOtherUser(
  supabaseAdmin: SupabaseAdmin,
  ownerId: string,
  count: number,
  existingClientId: string,
): Promise<void> {
  await supabaseAdmin.from("audit_log").insert({
    owner_id: ownerId,
    action: "client_link_phone_belongs_to_other_user",
    resource: "client",
    resource_id: existingClientId,
    details: { count } as never,
  } as never);
}

const CLIENT_COLUMNS = "id, owner_id, full_name, phone, email, birthday, cpf";
const CLIENT_COLUMNS_WITH_USER = `${CLIENT_COLUMNS}, user_id`;

/**
 * Vincula a cliente autenticada (telefone verificado via OTP) à sua linha em
 * public.clients para o salão identificado por owner_id, criando essa linha
 * na primeira visita se necessário.
 *
 * DEFEITO CORRIGIDO (FASE G6.2-E, 08/11/2026): as duas buscas abaixo podiam
 * legitimamente devolver 0, 1 ou MAIS de 1 linha (telefone de teste repetido
 * deixou clientes órfãos duplicados) — `.maybeSingle()` só perdoa 0 linhas;
 * com 2+ linhas ele lança exatamente "JSON object requested, multiple (or
 * no) rows returned" (confirmado lendo @supabase/postgrest-js instalado),
 * que chegava cru no toast da cliente. Agora pedimos a lista inteira
 * (ordenada por created_at) e tratamos 0/1/N nós mesmos, sem nunca apagar ou
 * unir linhas — só registramos a duplicidade em audit_log pra a dona
 * decidir a limpeza depois. Critério determinístico: a linha MAIS ANTIGA é
 * a escolhida, por ser a que mais provavelmente corresponde ao primeiro
 * cadastro real.
 *
 * FASE SEG-FIX-2 (S6-01/S6-02, 29/11/2026): a busca por telefone deixou de
 * comparar `phone` cru (igualdade de string — "+5511987654321" gravado
 * manualmente pela dona nunca batia com "+551187654321" que o Auth devolve
 * pra um número sem o 9º dígito, por exemplo) e passou a comparar
 * `phone_canonical` (coluna gerada por public.normalize_phone_br, migration
 * SEG-FIX-2) — a mesma pessoa em formatos diferentes agora sempre bate.
 * Além disso, a busca deixou de filtrar só `user_id IS NULL`: agora busca
 * TODAS as linhas com o mesmo telefone canônico nesta empresa e separa em
 * duas situações — (a) linha(s) sem user_id (cadastro manual da
 * profissional ainda não vinculado a uma conta do portal): vincula na mais
 * antiga, como antes; (b) linha(s) já com user_id de OUTRA conta (nunca
 * pode ser a própria userId, porque isso já teria retornado na busca
 * por user_id acima): NUNCA rouba o cadastro — registra em audit_log (sem
 * telefone) e devolve o mesmo erro genérico de sempre, sem criar uma
 * segunda linha duplicada pra essa pessoa.
 */
export async function linkClientAccountCore(
  supabaseAdmin: SupabaseAdmin,
  deps: LinkClientAccountDeps,
  userId: string,
  data: LinkInputData,
): Promise<{ client: ClientRow; created: boolean }> {
  const phone = await deps.getPhoneForUser(userId);
  if (!phone) {
    throw new Error("Não foi possível confirmar o telefone da conta.");
  }
  const canonicalPhone = canonicalPhoneBR(phone);

  const { data: byUserRows, error: byUserErr } = await supabaseAdmin
    .from("clients")
    .select(CLIENT_COLUMNS)
    .eq("owner_id", data.owner_id)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (byUserErr) failInternal("Falha ao buscar cliente vinculada", byUserErr);
  if (byUserRows && byUserRows.length > 0) {
    if (byUserRows.length > 1) {
      await logDuplicateClients(
        supabaseAdmin,
        data.owner_id,
        "vinculada_ao_mesmo_usuario",
        byUserRows.length,
        byUserRows[0].id,
      );
    }
    return { client: byUserRows[0] as ClientRow, created: false };
  }

  const { data: byCanonicalRows, error: byCanonicalErr } = await supabaseAdmin
    .from("clients")
    .select(CLIENT_COLUMNS_WITH_USER)
    .eq("owner_id", data.owner_id)
    .eq("phone_canonical", canonicalPhone)
    .order("created_at", { ascending: true });
  if (byCanonicalErr) failInternal("Falha ao buscar cliente pelo telefone", byCanonicalErr);

  const rows = (byCanonicalRows ?? []) as Array<ClientRow & { user_id: string | null }>;
  const unclaimed = rows.filter((r) => !r.user_id);
  const claimedByOther = rows.filter((r) => r.user_id);

  if (unclaimed.length > 0) {
    if (unclaimed.length > 1) {
      await logDuplicateClients(
        supabaseAdmin,
        data.owner_id,
        "orfa_mesmo_telefone",
        unclaimed.length,
        unclaimed[0].id,
      );
    }
    const chosen = unclaimed[0];
    const { data: updated, error } = await supabaseAdmin
      .from("clients")
      .update({ user_id: userId })
      .eq("id", chosen.id)
      .select(CLIENT_COLUMNS)
      .single();
    if (error) failInternal("Falha ao vincular cliente órfã existente", error);
    return { client: updated as ClientRow, created: false };
  }

  if (claimedByOther.length > 0) {
    await logPhoneBelongsToOtherUser(
      supabaseAdmin,
      data.owner_id,
      claimedByOther.length,
      claimedByOther[0].id,
    );
    failInternal(
      "Telefone já vinculado a outra conta nesta empresa",
      new Error("phone_canonical already claimed by a different user_id"),
    );
  }

  if (!data.full_name) {
    throw new Error("Nome é obrigatório para o primeiro cadastro.");
  }
  if (!data.accepted_terms) {
    throw new Error(
      "É preciso aceitar os Termos de Uso e a Política de Privacidade para continuar.",
    );
  }

  const { data: created, error: createErr } = await supabaseAdmin
    .from("clients")
    .insert({
      owner_id: data.owner_id,
      user_id: userId,
      full_name: data.full_name,
      phone,
      email: data.email || null,
      birthday: data.birthday || null,
      cpf: data.cpf || null,
      how_found: data.how_found || null,
      terms_accepted_at: new Date().toISOString(),
    })
    .select(CLIENT_COLUMNS)
    .single();
  if (createErr) {
    // Corrida (FASE SEG-FIX-2): duas requisições quase simultâneas pro MESMO
    // telefone verificado (double-tap, retry de rede) podem ambas chegar
    // até aqui — só uma ganha a corrida de INSERT, a outra bate no índice
    // novo (clients_owner_phone_canonical_unique_idx). Não é um erro de
    // verdade pra quem perdeu a corrida: é a MESMA cliente, criada pela
    // outra requisição um instante antes. Busca a linha vencedora e segue
    // de forma idempotente (garantindo o vínculo, se por algum motivo ainda
    // não tiver) em vez de devolver erro pra quem só clicou "continuar" uma
    // vez.
    if (
      createErr.code === "23505" &&
      createErr.message.includes("clients_owner_phone_canonical_unique_idx")
    ) {
      const { data: winner, error: winnerErr } = await supabaseAdmin
        .from("clients")
        .select(CLIENT_COLUMNS_WITH_USER)
        .eq("owner_id", data.owner_id)
        .eq("phone_canonical", canonicalPhone)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (winnerErr || !winner)
        failInternal("Falha ao recuperar cliente após corrida de criação", createErr);
      const won = winner as ClientRow & { user_id: string | null };
      if (!won.user_id) {
        const { data: linked, error: linkErr } = await supabaseAdmin
          .from("clients")
          .update({ user_id: userId })
          .eq("id", won.id)
          .select(CLIENT_COLUMNS)
          .single();
        if (linkErr) failInternal("Falha ao vincular cliente após corrida de criação", linkErr);
        return { client: linked as ClientRow, created: false };
      }
      if (won.user_id === userId) {
        return { client: won as ClientRow, created: false };
      }
      // A vencedora da corrida já pertence a OUTRA conta (não a quem perdeu
      // a corrida de INSERT) — mesmo "nunca roubar" do ramo claimedByOther
      // acima, só que descoberto um passo depois (a corrida só se revela no
      // 23505). Nunca devolver essa linha pra esta sessão.
      await logPhoneBelongsToOtherUser(supabaseAdmin, data.owner_id, 1, won.id);
      failInternal(
        "Telefone já vinculado a outra conta nesta empresa (corrida de criação)",
        new Error("phone_canonical already claimed by a different user_id (race)"),
      );
    }
    failInternal("Falha ao criar cadastro de cliente", createErr);
  }
  return { client: created as ClientRow, created: true };
}
