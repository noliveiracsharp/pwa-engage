import { supabase } from "@/integrations/supabase/client";

export type CanalCobranca = "whatsapp" | "email";

/** Reutiliza o motor externo; nunca registra sucesso antes da confirmação do provedor. */
export async function enviarCobrancaDireta(tituloId: string, canal: CanalCobranca, pedidoId: string, canalEmail: string) {
  const { data, error } = await supabase.functions.invoke("cobranca-regua", {
    body: { acao: "cobranca_enviar", titulo_id: tituloId, canal, pedido_id: pedidoId, canal_id: canalEmail || null, origem: typeof window === "undefined" ? null : window.location.origin },
  });
  if (error) {
    let mensagem = error.message;
    try {
      const response = (error as { context?: Response }).context;
      if (response) mensagem = ((await response.json()) as { erro?: string }).erro || mensagem;
    } catch { /* conserva o erro original */ }
    throw new Error(mensagem);
  }
  const resultado = data as { ok?: boolean; erro?: string } | null;
  if (resultado?.ok !== true) throw new Error(resultado?.erro || "Atualize o motor de cobrança para habilitar o envio direto.");
}