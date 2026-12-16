/** Envio de Pix a fornecedores pelo banco integrado (Contas a Pagar). Regras puras, espelhadas na função
 *  "banco-cobranca" (versão 3) e em supabase/sql/conectcon-pix-envio.sql. */
export type StatusPixEnvio = "enviando" | "processando" | "aguardando_aprovacao" | "agendado" | "pago" | "falhou" | "incerto";

export const STATUS_PIX_ENVIO: Record<StatusPixEnvio, { label: string; cls: string; ajuda: string }> = {
  enviando: { label: "Pix sendo enviado", cls: "bg-muted text-muted-foreground", ajuda: "O pedido foi registrado e ainda não tem resposta do banco." },
  processando: { label: "Pix em processamento", cls: "bg-primary/10 text-primary", ajuda: "O banco aceitou o pedido e está concluindo a transferência." },
  aguardando_aprovacao: { label: "Pix aguardando aprovação", cls: "bg-warning/15 text-warning", ajuda: "Aprove o pagamento no aplicativo ou no Internet Banking do banco." },
  agendado: { label: "Pix agendado no banco", cls: "bg-primary/10 text-primary", ajuda: "O banco agendou o pagamento." },
  pago: { label: "Pix pago", cls: "bg-success/15 text-success", ajuda: "O banco confirmou o pagamento e a conta foi baixada." },
  falhou: { label: "Pix não enviado", cls: "bg-destructive/10 text-destructive", ajuda: "O dinheiro não saiu da conta. Você pode tentar de novo." },
  incerto: { label: "Pix sem confirmação", cls: "bg-destructive/10 text-destructive", ajuda: "O banco não confirmou se o Pix saiu. Confira o extrato antes de qualquer nova tentativa." },
};

const VIVOS: StatusPixEnvio[] = ["enviando", "processando", "aguardando_aprovacao", "agendado", "incerto"];
/** Em andamento: enquanto estiver assim, o título não aceita outro Pix. */
export const pixEnvioVivo = (s: unknown): boolean => VIVOS.includes(s as StatusPixEnvio);
export const statusPixEnvio = (s: unknown): StatusPixEnvio => (s && String(s) in STATUS_PIX_ENVIO ? (String(s) as StatusPixEnvio) : "incerto");

/** Resposta do banco ao incluir o Pix (tipoRetorno do Inter). Sem tipo reconhecido, fica sem confirmação. */
export function statusDoRetorno(tipoRetorno: unknown): StatusPixEnvio {
  switch (String(tipoRetorno ?? "").toUpperCase()) {
    case "APROVACAO": return "aguardando_aprovacao";
    case "AGENDADO": return "agendado";
    case "PROCESSADO": return "processando";
    default: return "incerto";
  }
}

/** Situação do Pix na consulta ao banco. Só "PAGO" baixa a conta; débito parcial exige conferência. */
export function statusDoBanco(status: unknown): StatusPixEnvio {
  switch (String(status ?? "").toUpperCase()) {
    case "PAGO": return "pago";
    case "AGUARDANDO_APROVACAO": return "aguardando_aprovacao";
    case "AGENDADO": return "agendado";
    case "CRIADO": case "APROVADO": case "ENVIADO": case "DEBITADO": return "processando";
    case "REPROVADO": case "EXPIRADO": case "CANCELADO": case "FALHA": case "CANCELADO_SEM_SALDO":
    case "NAO_DEBITADO": case "AGENDAMENTO_CANCELADO": return "falhou";
    default: return "incerto";
  }
}

/** Resposta HTTP do envio: recusa clara (4xx) não movimenta a conta; sem resposta ou erro do banco fica sem confirmação. */
export function desfechoEnvio(http: number | null): "aceito" | "recusado" | "incerto" {
  if (http === null) return "incerto";
  if (http >= 200 && http < 300) return "aceito";
  return http >= 400 && http < 500 && http !== 408 ? "recusado" : "incerto";
}

/** Só libera manualmente o envio que ficou sem protocolo do banco, 10 minutos depois. */
export function podeLiberarPix(e: { status: unknown; tem_protocolo: unknown; criado_em: unknown }, agora = Date.now()): boolean {
  const s = String(e.status);
  const criado = Date.parse(String(e.criado_em ?? ""));
  return (s === "enviando" || s === "incerto") && !e.tem_protocolo && Number.isFinite(criado) && agora - criado >= 10 * 60_000;
}

export const SCRIPT_PIX = "conectcon-pix-envio.sql";
/** Traduz o erro para quem está na tela. */
export function erroPixEnvio(msg: string): string {
  if (/fn_pix_envio|schema cache|does not exist|PGRST202/i.test(msg)) return `O envio de Pix ainda não foi instalado no banco de dados. Rode o script ${SCRIPT_PIX} no SQL Editor.`;
  if (/T[ií]tulo sem boleto emitido|A[cç][aã]o desconhecida|conta que recebe/i.test(msg)) return "O motor bancário está desatualizado. Publique a versão 3 da função \"banco-cobranca\".";
  return msg || "Não foi possível enviar o Pix.";
}

/** Um Pix enviado, como o banco de dados devolve (lista por título ou resposta do motor bancário). */
export type PixEnvio = {
  id: string; status: StatusPixEnvio; valor: number; erro: string; tem_protocolo: boolean; criado_em: string;
  conta_bancaria_id: string; pix_tipo: string; pix_chave: string; favorecido: string;
};
export function pixEnvioDe(v: unknown): PixEnvio | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || !o["id"]) return null;
  const s = (k: string) => (o[k] == null ? "" : String(o[k]));
  return {
    id: s("id"), status: statusPixEnvio(o["status"]), valor: Number(o["valor"] ?? 0) || 0, erro: s("erro"),
    tem_protocolo: Boolean(o["tem_protocolo"] ?? o["codigo_solicitacao"]), criado_em: s("criado_em"),
    conta_bancaria_id: s("conta_bancaria_id"), pix_tipo: s("pix_tipo"), pix_chave: s("pix_chave"), favorecido: s("favorecido"),
  };
}
