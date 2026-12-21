export type EnvioComprovacao = {
  id: string; canal: string; destino: string | null; status: string; erro: string | null;
  enviado_em: string; aberto_em: string | null; aberturas: number; origem: string;
};
export type AcessoComprovacao = { envio_id: string; documento: string; lido_em: string };
export type NotaComprovacao = { id: string; tipo: string; numero: string | null; status: string; criada_em: string; autorizacao_registrada_em: string | null };
export type DadosComprovacao = { envios: EnvioComprovacao[]; leituras: AcessoComprovacao[]; notas: NotaComprovacao[]; limitado: boolean };

export function estadoEnvio(status: string, acesso: boolean) {
  if (status === "falhou") return "Falhou";
  if (status === "incerto") return "Sem confirmação";
  if (status === "pendente") return "Aguardando confirmação";
  if (acesso || status === "aberto") return "Acesso detectado";
  if (status === "enviado") return "Aceito pelo provedor";
  return "Estado não identificado";
}

export function eventoAcesso(documento: string) {
  return ({ email: "Abertura de e-mail detectada", fatura: "Acessou a página da fatura", boleto: "Solicitou o boleto", nota: "Solicitou a nota fiscal" } as Record<string, string>)[documento] ?? "Acesso não classificado";
}

/** Data registrada pelo sistema, não data fiscal oficial; nunca substitui o PDF/XML. */
export function autorizacaoPosterior(nota: NotaComprovacao, envios: EnvioComprovacao[]) {
  if (nota.status !== "autorizada" || !nota.autorizacao_registrada_em) return false;
  const data = Date.parse(nota.autorizacao_registrada_em);
  const aceitos = envios.filter(e => e.status === "enviado" || e.status === "aberto");
  return Number.isFinite(data) && aceitos.length > 0 && aceitos.every(e => Date.parse(e.enviado_em) < data);
}

export const limiteComprovacao = "Um acesso é associado ao link enviado para esse destinatário; não identifica quem o abriu. Abertura de e-mail não comprova leitura humana nem leitura da nota ou do boleto. Solicitar um documento não comprova download concluído. Os registros antigos não guardam quais documentos estavam disponíveis em cada envio.";