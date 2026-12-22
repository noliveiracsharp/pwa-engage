/** Pagamentos pelo banco integrado em Contas a Pagar: Pix na chave do fornecedor e boleto pela linha digitável.
 *  Regras puras, espelhadas na função "banco-cobranca" (versão 6) e em supabase/sql/conectcon-pix-envio.sql. */
export type MeioPagamentoBanco = "pix" | "boleto";
/** Só estas formas enviam dinheiro pela integração; as demais continuam na baixa manual. */
export const meioDaForma = (forma: string): MeioPagamentoBanco | null => forma === "Pix" ? "pix" : forma === "Boleto" ? "boleto" : null;
export const meioPagamentoBanco = (m: unknown): MeioPagamentoBanco => (m === "boleto" ? "boleto" : "pix");
export type StatusPixEnvio = "enviando" | "processando" | "aguardando_aprovacao" | "agendado" | "pago" | "falhou" | "incerto";

export const STATUS_PIX_ENVIO: Record<StatusPixEnvio, { label: string; cls: string; ajuda: string }> = {
  enviando: { label: "Pix sendo enviado", cls: "bg-muted text-muted-foreground", ajuda: "O pedido foi registrado e ainda não tem resposta do banco." },
  processando: { label: "Pix em processamento", cls: "bg-primary/10 text-primary", ajuda: "O banco aceitou o pedido e está concluindo a transferência." },
  aguardando_aprovacao: { label: "Pix aguardando aprovação", cls: "bg-warning/15 text-warning", ajuda: "Aprove o pagamento no aplicativo ou no Internet Banking do banco." },
  agendado: { label: "Pix agendado no banco", cls: "bg-primary/10 text-primary", ajuda: "O banco agendou o pagamento." },
  pago: { label: "Pix pago", cls: "bg-success/15 text-success", ajuda: "O banco confirmou o pagamento. O valor foi abatido da conta; eventual saldo restante continua em aberto." },
  falhou: { label: "Pix não enviado", cls: "bg-destructive/10 text-destructive", ajuda: "O dinheiro não saiu da conta. Você pode tentar de novo." },
  incerto: { label: "Pix sem confirmação", cls: "bg-destructive/10 text-destructive", ajuda: "O banco não confirmou se o Pix saiu. Confira o extrato antes de qualquer nova tentativa." },
};

const VIVOS: StatusPixEnvio[] = ["enviando", "processando", "aguardando_aprovacao", "agendado", "incerto"];
/** Em andamento: enquanto estiver assim, o título não aceita outro Pix. */
export const pixEnvioVivo = (s: unknown): boolean => VIVOS.includes(s as StatusPixEnvio);
export const statusPixEnvio = (s: unknown): StatusPixEnvio => (s && String(s) in STATUS_PIX_ENVIO ? (String(s) as StatusPixEnvio) : "incerto");

/** Os mesmos estados para o boleto pago pelo banco, com os textos do boleto. */
export const STATUS_BOLETO_PAGAMENTO: Record<StatusPixEnvio, { label: string; cls: string; ajuda: string }> = {
  enviando: { ...STATUS_PIX_ENVIO.enviando, label: "Boleto sendo enviado" },
  processando: { ...STATUS_PIX_ENVIO.processando, label: "Boleto em processamento", ajuda: "O banco aceitou o pedido e está concluindo o pagamento." },
  aguardando_aprovacao: { ...STATUS_PIX_ENVIO.aguardando_aprovacao, label: "Boleto aguardando aprovação" },
  agendado: { ...STATUS_PIX_ENVIO.agendado, label: "Boleto agendado no banco" },
  pago: { ...STATUS_PIX_ENVIO.pago, label: "Boleto pago" },
  falhou: { ...STATUS_PIX_ENVIO.falhou, label: "Boleto não pago" },
  incerto: { ...STATUS_PIX_ENVIO.incerto, label: "Boleto sem confirmação", ajuda: "O banco não confirmou se o boleto foi pago. Confira o extrato antes de qualquer nova tentativa." },
};
/** Rótulo, cor e orientação da situação conforme o meio (Pix ou boleto). */
export const statusPagamentoBanco = (meio: unknown, status: StatusPixEnvio) =>
  (meioPagamentoBanco(meio) === "boleto" ? STATUS_BOLETO_PAGAMENTO : STATUS_PIX_ENVIO)[status];

/** Situação do pagamento de boleto no banco (statusPagamento do Inter). Só "REALIZADO"/"PAGO" baixa a conta. */
export function statusDoBoleto(status: unknown): StatusPixEnvio {
  switch (String(status ?? "").toUpperCase()) {
    case "REALIZADO": case "PAGO": case "AGENDADO_REALIZADO": return "pago";
    case "AGUARDANDO_APROVACAO": return "aguardando_aprovacao";
    case "AGENDADO": case "PAGAMENTO_AGENDADO": case "PAGAMENTO_COBRANCA_AGENDADO": return "agendado";
    case "EMPROCESSAMENTO": case "APROVADO": case "APROVADO_NOVO_PAGAMENTO": case "APROVADO_AGUARDO_RETENTATIVA": return "processando";
    case "CANCELADO": case "AGENDADO_CANCELADO": case "REPROVADO": case "ERRO": case "ERRO_PAGAMENTO":
    case "APROVACAO_EXPIRADA": case "AGENDADO_NAO_REALIZADO": return "falhou";
    default: return "incerto";
  }
}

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
/** Versão da função "banco-cobranca" que paga boleto pelo valor informado (juros, multa ou desconto). */
export const VERSAO_MOTOR_BANCO = 6;
export const erroMotorDesatualizado = () => `O motor bancário está desatualizado. Publique a versão ${VERSAO_MOTOR_BANCO} da função "banco-cobranca".`;
/** Traduz o erro para quem está na tela. */
export function erroPixEnvio(msg: string, meio: MeioPagamentoBanco = "pix"): string {
  if (/fn_pix_envio|fn_boleto_pagamento|_pag_banco|schema cache|does not exist|PGRST202/i.test(msg)) {
    return meio === "boleto"
      ? `O pagamento de boleto pelo banco ainda não foi instalado no banco de dados. Rode o script ${SCRIPT_PIX} no SQL Editor.`
      : `O envio de Pix ainda não foi instalado no banco de dados. Rode o script ${SCRIPT_PIX} no SQL Editor.`;
  }
  if (/T[ií]tulo sem boleto emitido|A[cç][aã]o desconhecida|conta que recebe|ainda n[aã]o (paga|consulta) boleto/i.test(msg)) return erroMotorDesatualizado();
  if (/fn_boleto_pagamento_reservar_valor|valor_titulo/i.test(msg)) return `O pagamento de boleto com juros ou desconto ainda não foi instalado no banco de dados. Rode o script ${SCRIPT_PIX} no SQL Editor.`;
  return msg || (meio === "boleto" ? "Não foi possível pagar o boleto." : "Não foi possível enviar o Pix.");
}

/** Um pagamento pelo banco (Pix ou boleto), como o banco de dados devolve (lista por título ou resposta do motor bancário). */
export type PixEnvio = {
  meio: MeioPagamentoBanco; linha_digitavel: string;
  id: string; status: StatusPixEnvio; valor: number; erro: string; tem_protocolo: boolean; criado_em: string;
  conta_bancaria_id: string; pix_tipo: string; pix_chave: string; favorecido: string;
};
export function pixEnvioDe(v: unknown): PixEnvio | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || !o["id"]) return null;
  const s = (k: string) => (o[k] == null ? "" : String(o[k]));
  return {
    meio: meioPagamentoBanco(o["meio"]), linha_digitavel: s("linha_digitavel"),
    id: s("id"), status: statusPixEnvio(o["status"]), valor: Number(o["valor"] ?? 0) || 0, erro: s("erro"),
    tem_protocolo: Boolean(o["tem_protocolo"] ?? o["codigo_solicitacao"]), criado_em: s("criado_em"),
    conta_bancaria_id: s("conta_bancaria_id"), pix_tipo: s("pix_tipo"), pix_chave: s("pix_chave"), favorecido: s("favorecido"),
  };
}

/** Valor solicitado é em reais; limites em centavos evitam comparação imprecisa. */
export function erroValorPix(valor: number, saldo: number): string | null {
  if (!Number.isFinite(valor) || valor <= 0) return "Informe um valor do Pix maior que zero.";
  if (Math.round(valor * 100) > Math.round(saldo * 100)) return "O valor do Pix não pode superar o saldo em aberto.";
  return null;
}

const centavos = (v: number) => Math.round(v * 100);
/** Boleto: o valor informado é o que sai da conta e quita todo o saldo em aberto; a diferença é juros e multa, ou desconto. */
export function ajusteBoleto(valor: number, saldo: number): { acrescimo: number; desconto: number } {
  const d = centavos(valor) - centavos(saldo);
  return { acrescimo: d > 0 ? d / 100 : 0, desconto: d < 0 ? -d / 100 : 0 };
}
export function erroValorBoleto(valor: number): string | null {
  return !Number.isFinite(valor) || valor <= 0 ? "Informe um valor do boleto maior que zero." : null;
}
/** Valor mínimo informado pelo banco ao recusar um boleto vencido ("Pagamento mínimo aceito: R$ 1262.27"). */
export function valorMinimoDaRecusa(erro: string): number | null {
  const t = /m[ií]nimo aceito:?\s*(?:R\$)?\s*(\d[\d.,]*\d|\d)/i.exec(erro)?.[1];
  if (!t) return null;
  const n = Number(/,\d{1,2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? centavos(n) / 100 : null;
}

/** A situação pode ser buscada no banco: pagamento em andamento com protocolo, ou boleto sem confirmação (procurado pela linha digitável). */
export const podeConsultarEnvio = (e: Pick<PixEnvio, "status" | "tem_protocolo" | "meio">): boolean =>
  pixEnvioVivo(e.status) && (e.tem_protocolo || (e.meio === "boleto" && e.status === "incerto"));

/** Teto de consultas ao banco por conferência (clique em Atualizar ou abertura de Contas a Pagar): uma por pagamento, em sequência. */
export const LIMITE_CONFERENCIA_BANCO = 30;
/** Pagamentos em andamento que o botão Atualizar confere no banco; o que passar do teto fica para o próximo clique. */
export function enviosParaConferir(envios: PixEnvio[], limite = LIMITE_CONFERENCIA_BANCO): { conferir: PixEnvio[]; restantes: number } {
  const todos = envios.filter(podeConsultarEnvio);
  return { conferir: todos.slice(0, limite), restantes: Math.max(0, todos.length - limite) };
}

export type ResultadoConferencia = { pagos: number; recusados: number; pendentes: number; erros: number; restantes: number };
/** Conta o desfecho de cada consulta: situação devolvida pelo banco, ou null quando a consulta falhou. */
export function contarConferencia(situacoes: (StatusPixEnvio | null)[], restantes = 0): ResultadoConferencia {
  const r: ResultadoConferencia = { pagos: 0, recusados: 0, pendentes: 0, erros: 0, restantes };
  for (const s of situacoes) {
    if (s === null) r.erros += 1; else if (s === "pago") r.pagos += 1; else if (s === "falhou") r.recusados += 1; else r.pendentes += 1;
  }
  return r;
}
/** O banco mudou a situação de algum pagamento (confirmou ou recusou): é quando a conferência feita ao abrir a tela avisa e recarrega. */
export const conferenciaMudouAlgo = (r: ResultadoConferencia): boolean => r.pagos > 0 || r.recusados > 0;
/** Aviso para quem clicou em Atualizar; null quando não havia pagamento a conferir. */
export function resumoConferencia(r: ResultadoConferencia): { tipo: "success" | "info" | "error"; texto: string } | null {
  const partes: string[] = [];
  if (r.pagos) partes.push(r.pagos === 1 ? "1 pagamento confirmado pelo banco e baixado" : `${r.pagos} pagamentos confirmados pelo banco e baixados`);
  if (r.recusados) partes.push(r.recusados === 1 ? "1 pagamento recusado pelo banco (continua em aberto)" : `${r.recusados} pagamentos recusados pelo banco (continuam em aberto)`);
  if (r.pendentes) partes.push(r.pendentes === 1 ? "1 pagamento ainda sem confirmação do banco" : `${r.pendentes} pagamentos ainda sem confirmação do banco`);
  if (r.erros) partes.push(r.erros === 1 ? "1 pagamento não pôde ser consultado agora" : `${r.erros} pagamentos não puderam ser consultados agora`);
  if (r.restantes) partes.push(`${r.restantes} ficaram para a próxima atualização`);
  if (!partes.length) return null;
  return { tipo: r.erros || r.recusados ? "error" : r.pagos ? "success" : "info", texto: `${partes.join("; ")}.` };
}
