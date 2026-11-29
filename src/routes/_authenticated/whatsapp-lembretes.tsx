import { createFileRoute, redirect } from "@tanstack/react-router";

// A conexão do WhatsApp (Evolution API, QR Code) foi unificada na aba
// "Conexão & IA" (/whatsapp/config) numa fase anterior. FASE LIMPEZA-1: a
// conexão individual e a Recepcionista IA saíram do app (ver whatsapp.tsx)
// — /whatsapp/config agora também redireciona, então este redirect vai
// direto pro destino final (/mais) em vez de passar por uma rota que só
// redirecionaria de novo. Mantida como redirecionamento para não quebrar
// links antigos que alguém possa ter salvo.
export const Route = createFileRoute("/_authenticated/whatsapp-lembretes")({
  beforeLoad: () => {
    throw redirect({ to: "/mais" });
  },
});
