// Testes do núcleo de linkClientAccount (FASE G6.2-E, 08/11/2026) — cobre o
// bug real reportado pela dona: "JSON object requested, multiple (or no)
// rows returned" ao confirmar o código OTP. Causa confirmada: duas consultas
// usavam `.maybeSingle()` sem `.limit(1)`, que só perdoa 0 linhas — com 2+
// linhas (telefones de teste repetidos deixaram clientes órfãos duplicados)
// ele lança exatamente esse erro. Aqui testamos 0/1/N linhas com um banco
// fake (nunca rede real).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  linkClientAccountCore,
  type LinkClientAccountDeps,
} from "../src/lib/client-link.server.ts";
import { canonicalPhoneBR } from "../src/lib/phone.ts";
import { FakeSupabaseAdmin } from "./helpers/fake-supabase.ts";

const OWNER = "owner-1";
const PHONE = "+5511999990064";
// FASE SEG-FIX-2: as linhas fixture precisam trazer phone_canonical já
// preenchido (como a coluna GERADA faria de verdade no banco real) — o
// fake não computa isso sozinho. PHONE já está no formato canônico, então
// canonicalPhoneBR(PHONE) === PHONE aqui, mas calculamos de verdade (em vez
// de repetir a constante) pra nunca dessincronizar se PHONE mudar.
const PHONE_CANONICAL = canonicalPhoneBR(PHONE);

function depsWithPhone(phone: string | null = PHONE): LinkClientAccountDeps {
  return { getPhoneForUser: async () => phone };
}

test("0 linhas (nem vinculada, nem órfã): cria o cadastro novo", async () => {
  const db = new FakeSupabaseAdmin({ tables: { clients: [] } });
  const result = await linkClientAccountCore(db as never, depsWithPhone(), "user-1", {
    owner_id: OWNER,
    full_name: "Cliente Teste",
    accepted_terms: true,
  });
  assert.equal(result.created, true);
  assert.equal(result.client.phone, PHONE);
});

test("0 linhas, sem nome/termos: pede cadastro (mensagem amigável, não quebra)", async () => {
  const db = new FakeSupabaseAdmin({ tables: { clients: [] } });
  await assert.rejects(
    () => linkClientAccountCore(db as never, depsWithPhone(), "user-1", { owner_id: OWNER }),
    /Nome é obrigatório/,
  );
});

test("1 linha já vinculada ao mesmo usuário: reaproveita, não cria outra", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-1",
          owner_id: OWNER,
          user_id: "user-1",
          full_name: "Já Cadastrada",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-02T00:00:00Z",
        },
      ],
    },
  });
  const result = await linkClientAccountCore(db as never, depsWithPhone(), "user-1", {
    owner_id: OWNER,
  });
  assert.equal(result.created, false);
  assert.equal(result.client.id, "client-1");
});

test("1 linha órfã (mesmo telefone, sem usuário): vincula, não cria outra", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-orfa",
          owner_id: OWNER,
          user_id: null,
          full_name: "Órfã Única",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-02T00:00:00Z",
        },
      ],
    },
  });
  const result = await linkClientAccountCore(db as never, depsWithPhone(), "user-novo", {
    owner_id: OWNER,
  });
  assert.equal(result.created, false);
  assert.equal(result.client.id, "client-orfa");
  const row = db.tables.clients.find((r) => r.id === "client-orfa");
  assert.equal(row?.user_id, "user-novo");
});

test("DEFEITO CORRIGIDO: 2+ linhas órfãs com o mesmo telefone não lança PGRST116 — escolhe a mais antiga, sem apagar nem unir nada", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-mais-nova",
          owner_id: OWNER,
          user_id: null,
          full_name: "Teste 2",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-17T00:58:30Z",
        },
        {
          id: "client-mais-antiga",
          owner_id: OWNER,
          user_id: null,
          full_name: "Teste 1",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-02T13:17:13Z",
        },
      ],
    },
  });
  const result = await linkClientAccountCore(db as never, depsWithPhone(), "user-novo", {
    owner_id: OWNER,
  });
  // Critério determinístico: a mais antiga.
  assert.equal(result.client.id, "client-mais-antiga");
  // As duas linhas continuam existindo — nada foi apagado nem unido.
  assert.equal(db.tables.clients.length, 2);
  const naoEscolhida = db.tables.clients.find((r) => r.id === "client-mais-nova");
  assert.equal(naoEscolhida?.user_id, null, "a linha não escolhida continua órfã, intacta");
  // Duplicidade registrada em audit_log, sem telefone/PII.
  const logs = db.tables.audit_log ?? [];
  const entry = logs.find((l) => l.action === "client_duplicate_detected");
  assert.ok(entry, "deveria ter logado a duplicidade");
  assert.deepEqual(entry?.details, { scope: "orfa_mesmo_telefone", count: 2 });
  assert.ok(!JSON.stringify(entry).includes(PHONE), "log não pode conter o telefone");
});

test("DEFEITO CORRIGIDO: 2+ linhas já vinculadas ao mesmo usuário não lança PGRST116 — escolhe a mais antiga", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-dup-2",
          owner_id: OWNER,
          user_id: "user-1",
          full_name: "Dup 2",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-09-01T00:00:00Z",
        },
        {
          id: "client-dup-1",
          owner_id: OWNER,
          user_id: "user-1",
          full_name: "Dup 1",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-01T00:00:00Z",
        },
      ],
    },
  });
  const result = await linkClientAccountCore(db as never, depsWithPhone(), "user-1", {
    owner_id: OWNER,
  });
  assert.equal(result.client.id, "client-dup-1");
  assert.equal(db.tables.clients.length, 2, "nenhuma linha apagada/unida");
});

// ===================== FASE SEG-FIX-2 (S6-01/S6-02) =====================

test("SEG-FIX-2: telefone confirmado em formato DIFERENTE do gravado (sem o 9º dígito) ainda reconhece a órfã existente pelo canônico", async () => {
  // Linha manual da profissional foi gravada com o número ANTIGO (10
  // dígitos, sem o 9º) — o Auth confirma o número MODERNO (11 dígitos, com
  // o 9) pra essa mesma pessoa. Comparação por igualdade de string nunca
  // bateria; por phone_canonical, bate.
  const oldFormatPhone = "+551199990064"; // equivalente a PHONE, sem o 9º dígito
  assert.equal(
    canonicalPhoneBR(oldFormatPhone),
    PHONE_CANONICAL,
    "sanity: os dois formatos têm o mesmo canônico",
  );
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-formato-antigo",
          owner_id: OWNER,
          user_id: null,
          full_name: "Cadastro Manual Antigo",
          phone: oldFormatPhone,
          phone_canonical: canonicalPhoneBR(oldFormatPhone),
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-02T00:00:00Z",
        },
      ],
    },
  });
  const result = await linkClientAccountCore(db as never, depsWithPhone(PHONE), "user-novo", {
    owner_id: OWNER,
  });
  assert.equal(result.created, false);
  assert.equal(result.client.id, "client-formato-antigo");
  const row = db.tables.clients.find((r) => r.id === "client-formato-antigo");
  assert.equal(row?.user_id, "user-novo");
});

test("SEG-FIX-2: telefone canônico já vinculado a OUTRA conta nesta empresa — nunca rouba, registra auditoria sem telefone, erro genérico", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-de-outra-conta",
          owner_id: OWNER,
          user_id: "user-dono-original",
          full_name: "Pertence a Outra Conta",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-08-02T00:00:00Z",
        },
      ],
    },
  });
  await assert.rejects(
    () =>
      linkClientAccountCore(db as never, depsWithPhone(PHONE), "user-novo-tentando", {
        owner_id: OWNER,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      // Mesma mensagem genérica de sempre (via failWithSupportCode/L07) —
      // nunca revela que o telefone já tem dono, nem quem é.
      assert.match(err.message, /Não foi possível concluir agora/);
      assert.match(err.message, /L07/);
      return true;
    },
  );
  // Nunca criou uma segunda linha duplicada pra essa pessoa.
  assert.equal(db.tables.clients.length, 1);
  assert.equal(
    db.tables.clients[0].user_id,
    "user-dono-original",
    "a linha original nunca é tocada/roubada",
  );
  const logs = db.tables.audit_log ?? [];
  const entry = logs.find((l) => l.action === "client_link_phone_belongs_to_other_user");
  assert.ok(entry, "deveria ter registrado em audit_log");
  assert.ok(!JSON.stringify(entry).includes(PHONE), "log não pode conter o telefone");
});

test("SEG-FIX-2: corrida na criação (23505 no índice novo), vencedora SEM user_id — recupera a linha vencedora e vincula, em vez de falhar", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        // A linha "vencedora" da corrida — outra requisição quase simultânea
        // já criou, ainda SEM user_id (a corrida foi na criação, não no
        // vínculo em si).
        {
          id: "client-vencedora-da-corrida",
          owner_id: OWNER,
          user_id: null,
          full_name: "Cliente Nova",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-11-29T10:00:00.001Z",
        },
      ],
    },
  });
  // Mas a BUSCA inicial por phone_canonical (antes do INSERT) é simulada
  // como se não tivesse achado nada ainda — por isso injetamos a falha só
  // no INSERT, representando a janela exata da corrida: a outra
  // requisição terminou de inserir DEPOIS da nossa busca e ANTES do nosso
  // INSERT.
  db.tables.clients = [];
  db.failNextInsertOn.clients = {
    code: "23505",
    message:
      'duplicate key value violates unique constraint "clients_owner_phone_canonical_unique_idx"',
  };
  // Mas a linha vencedora já existe de verdade no momento da RECUPERAÇÃO
  // (depois do INSERT falhar) — simulamos isso inserindo-a só agora, como
  // se a outra requisição tivesse comitado entre o nosso INSERT e a nossa
  // busca de recuperação (ordem determinística o bastante pro teste: o
  // fake não é concorrente de verdade).
  db.tables.clients.push({
    id: "client-vencedora-da-corrida",
    owner_id: OWNER,
    user_id: null,
    full_name: "Cliente Nova",
    phone: PHONE,
    phone_canonical: PHONE_CANONICAL,
    email: null,
    birthday: null,
    cpf: null,
    created_at: "2026-11-29T10:00:00.001Z",
  });

  const result = await linkClientAccountCore(
    db as never,
    depsWithPhone(PHONE),
    "user-que-perdeu-a-corrida",
    {
      owner_id: OWNER,
      full_name: "Cliente Nova",
      accepted_terms: true,
    },
  );
  assert.equal(result.created, false, "não é reportado como 'criado' de novo — é a mesma cliente");
  assert.equal(result.client.id, "client-vencedora-da-corrida");
  assert.equal(db.tables.clients.length, 1, "nunca cria uma segunda linha duplicada");
  const row = db.tables.clients.find((r) => r.id === "client-vencedora-da-corrida");
  assert.equal(
    row?.user_id,
    "user-que-perdeu-a-corrida",
    "vincula a vencedora à sessão que perdeu a corrida de criação",
  );
});

test("DEFEITO CORRIGIDO (revisão do PR #156): corrida na criação cuja vencedora já pertence a OUTRA conta — nunca devolve o cadastro de terceiro, erro genérico + audit_log, nenhuma linha tocada ou criada", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-vencedora-de-outra-conta",
          owner_id: OWNER,
          user_id: "user-dono-original",
          full_name: "Cliente De Outra Conta",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-11-29T10:00:00.001Z",
        },
      ],
    },
  });
  // Mesma simulação de corrida dos outros testes: a busca inicial não achou
  // nada (a outra requisição ainda não tinha comitado), o INSERT bate no
  // índice novo, e só na recuperação a linha vencedora aparece — só que,
  // aqui, ela já pertence a uma conta DIFERENTE da que perdeu a corrida.
  db.tables.clients = [];
  db.failNextInsertOn.clients = {
    code: "23505",
    message:
      'duplicate key value violates unique constraint "clients_owner_phone_canonical_unique_idx"',
  };
  db.tables.clients.push({
    id: "client-vencedora-de-outra-conta",
    owner_id: OWNER,
    user_id: "user-dono-original",
    full_name: "Cliente De Outra Conta",
    phone: PHONE,
    phone_canonical: PHONE_CANONICAL,
    email: null,
    birthday: null,
    cpf: null,
    created_at: "2026-11-29T10:00:00.001Z",
  });

  await assert.rejects(
    () =>
      linkClientAccountCore(db as never, depsWithPhone(PHONE), "user-que-perdeu-a-corrida", {
        owner_id: OWNER,
        full_name: "Cliente Nova",
        accepted_terms: true,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      // Mesma mensagem genérica de sempre — nunca revela que o telefone já
      // tem dono, nem quem é, nem que houve uma corrida.
      assert.match(err.message, /Não foi possível concluir agora/);
      assert.match(err.message, /L07/);
      return true;
    },
  );
  assert.equal(db.tables.clients.length, 1, "nunca cria uma segunda linha duplicada");
  assert.equal(
    db.tables.clients[0].user_id,
    "user-dono-original",
    "a linha da vencedora nunca é tocada/roubada pra outra conta",
  );
  const logs = db.tables.audit_log ?? [];
  const entry = logs.find((l) => l.action === "client_link_phone_belongs_to_other_user");
  assert.ok(entry, "deveria ter registrado em audit_log, mesmo descoberto na corrida");
  assert.ok(!JSON.stringify(entry).includes(PHONE), "log não pode conter o telefone");
});

test("corrida na criação cuja vencedora já é a PRÓPRIA sessão (ex.: retry de rede) — devolve a mesma linha, idempotente, sem criar duplicata", async () => {
  const db = new FakeSupabaseAdmin({
    tables: {
      clients: [
        {
          id: "client-vencedora-propria-sessao",
          owner_id: OWNER,
          user_id: "user-que-perdeu-a-corrida",
          full_name: "Cliente Nova",
          phone: PHONE,
          phone_canonical: PHONE_CANONICAL,
          email: null,
          birthday: null,
          cpf: null,
          created_at: "2026-11-29T10:00:00.001Z",
        },
      ],
    },
  });
  db.tables.clients = [];
  db.failNextInsertOn.clients = {
    code: "23505",
    message:
      'duplicate key value violates unique constraint "clients_owner_phone_canonical_unique_idx"',
  };
  db.tables.clients.push({
    id: "client-vencedora-propria-sessao",
    owner_id: OWNER,
    user_id: "user-que-perdeu-a-corrida",
    full_name: "Cliente Nova",
    phone: PHONE,
    phone_canonical: PHONE_CANONICAL,
    email: null,
    birthday: null,
    cpf: null,
    created_at: "2026-11-29T10:00:00.001Z",
  });

  const result = await linkClientAccountCore(
    db as never,
    depsWithPhone(PHONE),
    "user-que-perdeu-a-corrida",
    {
      owner_id: OWNER,
      full_name: "Cliente Nova",
      accepted_terms: true,
    },
  );
  assert.equal(result.created, false);
  assert.equal(result.client.id, "client-vencedora-propria-sessao");
  assert.equal(db.tables.clients.length, 1, "nunca cria uma segunda linha duplicada");
  assert.equal(
    db.tables.clients[0].user_id,
    "user-que-perdeu-a-corrida",
    "linha permanece vinculada à própria sessão, sem nenhuma mudança",
  );
});

test("telefone não confirmado (conta de auth inexistente/sem telefone): mensagem amigável, nunca erro técnico", async () => {
  const db = new FakeSupabaseAdmin({ tables: { clients: [] } });
  await assert.rejects(
    () =>
      linkClientAccountCore(db as never, depsWithPhone(null), "user-fantasma", { owner_id: OWNER }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, "Não foi possível confirmar o telefone da conta.");
      return true;
    },
  );
});
