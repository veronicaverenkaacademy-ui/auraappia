import { supabase } from "@/integrations/supabase/client";
import { canonicalPhoneBR } from "@/lib/phone";

export type Client = {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  birthday: string | null;
  notes: string | null;
  tags: string[];
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
};

const PHONE_UNIQUE_INDEX = "clients_owner_phone_canonical_unique_idx";

// FASE SEG-FIX-2 (S6-01): nome legível pro erro de telefone duplicado — lê
// pelo cliente comum (escopado por RLS, clients_own_all) pra nunca vazar o
// nome de uma cliente de outro estúdio, mesmo em teoria (o índice novo é
// por owner_id, então o conflito só pode ser dentro do próprio estúdio de
// quem está salvando, mas a consulta nunca depende disso por acidente).
async function findConflictingClientName(
  phone: string,
  excludeId: string | undefined,
): Promise<string | null> {
  const canonical = canonicalPhoneBR(phone);
  let query = supabase.from("clients").select("full_name").eq("phone_canonical", canonical);
  if (excludeId) query = query.neq("id", excludeId);
  const { data } = await query.limit(1).maybeSingle();
  return (data as { full_name: string } | null)?.full_name ?? null;
}

export type Anamnesis = {
  client_id: string;
  allergies: string | null;
  medications: string | null;
  restrictions: string | null;
  contraindications: string | null;
  pregnant: boolean | null;
  skin_type: string | null;
  notes: string | null;
  updated_at: string;
};

export type Appointment = {
  id: string;
  client_id: string;
  service_id: string | null;
  service_name: string | null;
  starts_at: string;
  ends_at: string;
  status: "pending" | "confirmed" | "completed" | "cancelled" | "no_show";
  price: number;
  notes: string | null;
};

export type ClientPhoto = {
  id: string;
  client_id: string;
  appointment_id: string | null;
  storage_path: string;
  kind: string;
  caption: string | null;
  created_at: string;
};

/**
 * DIAGNÓSTICO TEMPORÁRIO — remover depois de confirmada a causa raiz real do
 * "Não autenticado" reportado nas escritas de cliente pela Agenda. Loga o estado
 * completo de sessão/usuário no console e embute o motivo técnico exato na mensagem
 * de erro (que aparece no toast), em vez do "Não autenticado" genérico.
 */
async function requireUser(callSite: string) {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const session = sessionData.session;

  if (sessionError || !session?.user) {
    const { data: userCheck, error: userError } = await supabase.auth.getUser();
    const diagnostics = {
      callSite,
      sessionError: sessionError ? { message: sessionError.message, name: sessionError.name } : null,
      hasSession: !!session,
      sessionExpiresAt: session?.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
      nowIso: new Date().toISOString(),
      getUserError: userError ? { message: userError.message, name: userError.name, status: (userError as { status?: number }).status } : null,
      getUserFoundUser: !!userCheck?.user,
    };
    // eslint-disable-next-line no-console
    console.error("[requireUser] Falha de autenticação —", diagnostics);

    const detail = sessionError?.message
      ?? userError?.message
      ?? (session ? "sessão encontrada, mas sem usuário" : "nenhuma sessão encontrada no navegador (localStorage)");
    throw new Error(`Não autenticado (${callSite}: ${detail})`);
  }

  return session.user;
}

export async function listClients(): Promise<Client[]> {
  const { data, error } = await supabase
    .from("clients")
    .select("*")
    .order("full_name");
  if (error) throw error;
  return data as Client[];
}

export async function getClient(id: string): Promise<Client> {
  const { data, error } = await supabase.from("clients").select("*").eq("id", id).single();
  if (error) throw error;
  return data as Client;
}

export async function upsertClient(input: Partial<Client> & { full_name: string }): Promise<Client> {
  const user = await requireUser("upsertClient");
  const payload = { ...input, owner_id: user.id };
  const { data, error } = await supabase.from("clients").upsert(payload).select().single();
  if (error) {
    // FASE SEG-FIX-2 (S6-01): o índice novo (owner_id, phone_canonical)
    // trava telefone duplicado no mesmo estúdio — devolve uma mensagem em
    // português dizendo quem já está cadastrada com esse telefone, em vez
    // do erro cru do Postgres ("duplicate key value violates unique
    // constraint..."). Qualquer outro 23505 (ex.: corrida improvável na própria
    // chave primária) ou qualquer outro código de erro segue cru, como já
    // acontecia antes desta fase.
    if (error.code === "23505" && error.message.includes(PHONE_UNIQUE_INDEX) && payload.phone) {
      const name = await findConflictingClientName(payload.phone, input.id);
      throw new Error(
        name
          ? `Já existe uma cliente com este telefone neste estúdio: ${name}. Abra o cadastro dela.`
          : "Já existe uma cliente com este telefone neste estúdio. Abra o cadastro dela.",
      );
    }
    throw error;
  }
  return data as Client;
}

export async function deleteClient(id: string) {
  const { error } = await supabase.from("clients").delete().eq("id", id);
  if (error) throw error;
}

export async function getAnamnesis(clientId: string): Promise<Anamnesis | null> {
  const { data, error } = await supabase
    .from("client_anamnesis")
    .select("*")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw error;
  return data as Anamnesis | null;
}

export async function upsertAnamnesis(clientId: string, input: Partial<Anamnesis>): Promise<void> {
  const user = await requireUser("upsertAnamnesis");
  const { error } = await supabase
    .from("client_anamnesis")
    .upsert({ ...input, client_id: clientId, owner_id: user.id });
  if (error) throw error;
}

export async function listAppointments(clientId: string): Promise<Appointment[]> {
  const { data, error } = await supabase
    .from("appointments")
    .select("*")
    .eq("client_id", clientId)
    .order("starts_at", { ascending: false });
  if (error) throw error;
  return data as Appointment[];
}

export async function listPhotos(clientId: string): Promise<(ClientPhoto & { url: string })[]> {
  const { data, error } = await supabase
    .from("client_photos")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  const photos = (data as ClientPhoto[]) ?? [];
  if (photos.length === 0) return [];
  const paths = photos.map((p) => p.storage_path);
  const { data: signed } = await supabase.storage.from("client-photos").createSignedUrls(paths, 3600);
  const map = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return photos.map((p) => ({ ...p, url: map.get(p.storage_path) ?? "" }));
}

export async function uploadPhoto(clientId: string, file: File, kind: string, caption?: string) {
  const user = await requireUser("uploadPhoto");
  const ext = file.name.split(".").pop() ?? "jpg";
  const path = `${user.id}/${clientId}/${crypto.randomUUID()}.${ext}`;
  const { error: upErr } = await supabase.storage.from("client-photos").upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (upErr) throw upErr;
  const { error: insErr } = await supabase.from("client_photos").insert({
    owner_id: user.id,
    client_id: clientId,
    storage_path: path,
    kind,
    caption: caption ?? null,
  });
  if (insErr) throw insErr;
}

export async function deletePhoto(id: string, storagePath: string) {
  await supabase.storage.from("client-photos").remove([storagePath]);
  const { error } = await supabase.from("client_photos").delete().eq("id", id);
  if (error) throw error;
}

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}