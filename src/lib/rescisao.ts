/** Rescisão contratual + Diagnóstico de Encerramento: regras puras (testadas em rescisao.test.ts). */

export type Classificacao = "Evitável" | "Parcialmente evitável" | "Inevitável" | "A classificar";

export const MOTIVOS: { value: string; label: string; classificacao: Classificacao; origem: string }[] = [
  { value: "atendimento", label: "Falha no atendimento / Suporte lento", classificacao: "Evitável", origem: "Operação" },
  { value: "tecnico", label: "Instabilidade técnica / Falhas em equipamentos ou sistema", classificacao: "Evitável", origem: "Produto / Técnico" },
  { value: "expectativa", label: "Expectativa não atendida (promessa de venda vs. entrega)", classificacao: "Evitável", origem: "Comercial / Implantação" },
  { value: "custo_beneficio", label: "Relação custo-benefício (preço alto para o valor percebido)", classificacao: "Evitável", origem: "Valor / Preço" },
  { value: "concorrente", label: "Proposta mais barata de concorrente", classificacao: "Parcialmente evitável", origem: "Mercado" },
  { value: "corte_orcamento", label: "Corte de orçamento do condomínio (sem troca de fornecedor)", classificacao: "Inevitável", origem: "Externo" },
  { value: "troca_sindico", label: "Troca de síndico / Decisão política da nova gestão ou assembleia", classificacao: "Inevitável", origem: "Externo" },
  { value: "outro", label: "Outro", classificacao: "A classificar", origem: "Análise manual" },
];

export const AREAS_FALHA = [
  { value: "nenhuma", label: "Não houve falha da ConectCon® (o motivo foi puramente externo ou financeiro)" },
  { value: "sla", label: "Tempo de resposta do suporte / SLA" },
  { value: "manutencao", label: "Qualidade da manutenção preventiva ou corretiva" },
  { value: "estabilidade", label: "Estabilidade do sistema / aplicativo / equipamentos" },
  { value: "postura", label: "Postura ou comunicação da equipe técnica ou de atendimento" },
  { value: "financeiro", label: "Financeiro / Faturamento / Cobrança" },
  { value: "implantacao", label: "Implantação inicial / Treinamento da equipe local" },
];

export const PILARES = [
  { value: "suporte", label: "Qualidade do Suporte Técnico" },
  { value: "equipamentos", label: "Estabilidade dos Equipamentos / Tecnologia" },
  { value: "comercial", label: "Atendimento Comercial / Gerente de Conta" },
  { value: "financeiro", label: "Clareza Financeira e Contratual" },
];
export const NOTAS_PILAR = ["Péssimo", "Ruim", "Regular", "Bom", "Excelente"];
export const CARGOS = ["Administradora", "Conselheiro", "Síndico", "Subsíndico"];
export const CANAIS = [
  { value: "atendimento", label: "Atendimento" },
  { value: "carta", label: "Carta / Notificação formal" },
  { value: "email", label: "E-mail" },
  { value: "link_sindico", label: "Link do síndico" },
  { value: "outro", label: "Outro" },
  { value: "portal_sindico", label: "Portal do síndico" },
  { value: "whatsapp", label: "WhatsApp" },
];
export const STATUS_RESCISAO: Record<string, string> = {
  aguardando_cliente: "Aguardando síndico", respondido: "Respondido", em_retencao: "Em retenção",
  retido: "Retido", efetivado: "Efetivado", descartado: "Descartado",
};

export type Contrato = {
  inicio?: string | null; vigencia_meses?: number | null; taxa_ativacao?: number | null;
  aviso_dias?: number | null; mensalidade?: number | null;
  oferta_id?: string | null; prazo_indeterminado?: boolean; apto?: boolean;
};
export type Contratacao = Contrato & {
  numero?: string | null; salvo?: boolean; sugerido_oferta?: boolean; rescindido?: boolean; em_analise?: boolean;
  total_pontual?: number; saldo_pontual?: number; parcelas_quitadas?: number; parcelas_pontuais?: number;
};
export type TituloRec = { id: string; vencimento: string; valor: number; status: string; descricao?: string | null;
  categoria?: string | null; origem_tipo?: string | null; origem_id?: string | null; valor_pago?: number | null };

/** Mesma lista conservadora de rescisao_titulo_mensal no SQL; títulos ambíguos ficam preservados. */
export function tituloDoContrato(t: TituloRec, c: Contrato): boolean {
  const mensal = ["mensalidade de contrato", "mensalidade", "serviço recorrente", "servico recorrente", "serviços recorrentes", "servicos recorrentes"];
  return mensal.includes((t.categoria ?? "").trim().toLowerCase()) && (c.oferta_id
    ? t.origem_tipo === "oferta" && t.origem_id === c.oferta_id
    : t.origem_tipo !== "oferta");
}
export type NovoTituloRescisao = { descricao: string; categoria: string; vencimento: string; valor: number };

export type CalculoRescisao = {
  completo: boolean;
  dataSolicitacao: string;
  vigenciaFim: string | null;
  mesesCumpridos: number;
  dentroVigencia: boolean;
  taxa: number;
  avisoDias: number;
  dataCorte: string;
  mensalidadesAviso: number;
  cancelar: TituloRec[];
  novos: NovoTituloRescisao[];
  totalAcerto: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const parse = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`);

export function somarMeses(s: string, m: number): string {
  const d = parse(s);
  const dia = d.getUTCDate();
  const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(dia, ultimo));
  return iso(alvo);
}
export function somarDias(s: string, n: number): string {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export function mesesEntre(a: string, b: string): number {
  const x = parse(a), y = parse(b);
  let m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
  if (y.getUTCDate() < x.getUTCDate()) m -= 1;
  return Math.max(0, m);
}

/**
 * Regras: antes do fim da vigência (início + N meses) cobra a taxa de ativação do contrato;
 * o aviso prévio (30/60 dias) garante 1 mensalidade a cada 30 dias, contando as já lançadas
 * entre a solicitação e a data de corte; títulos abertos depois do corte são cancelados.
 */
export function calcularRescisao(c: Contrato, dataSolicitacao: string, titulos: TituloRec[] = []): CalculoRescisao {
  const aviso = Math.max(0, Math.round(Number(c.aviso_dias ?? 30)));
  const vig = Math.max(0, Math.round(Number(c.vigencia_meses ?? 0)));
  const inicio = c.inicio ? c.inicio.slice(0, 10) : null;
  const mensal = r2(Number(c.mensalidade ?? 0));
  const vigenciaFim = inicio && vig > 0 && !c.prazo_indeterminado ? somarMeses(inicio, vig) : null;
  const dentroVigencia = !!vigenciaFim && dataSolicitacao < vigenciaFim;
  const taxa = dentroVigencia ? r2(Number(c.taxa_ativacao ?? 0)) : 0;
  const dataCorte = somarDias(dataSolicitacao, aviso);
  const mensalidadesAviso = Math.ceil(aviso / 30);

  const ativos = titulos.filter((t) => t.status !== "cancelado" && tituloDoContrato(t, c));
  const noAviso = ativos.filter((t) => t.vencimento.slice(0, 10) > dataSolicitacao && t.vencimento.slice(0, 10) <= dataCorte).length;
  const cancelar = ativos.filter((t) => t.status === "aberto" && Number(t.valor_pago ?? 0) === 0 && t.vencimento.slice(0, 10) > dataCorte);

  const novos: NovoTituloRescisao[] = [];
  if (taxa > 0) novos.push({ descricao: "Rescisão contratual — Taxa de ativação (rescisão antecipada)", categoria: "Rescisão contratual", vencimento: somarDias(dataSolicitacao, 10), valor: taxa });
  if (mensal > 0) {
    for (let k = noAviso + 1; k <= mensalidadesAviso; k++) {
      novos.push({ descricao: `Rescisão contratual — Mensalidade do aviso prévio ${k}/${mensalidadesAviso}`, categoria: "Mensalidade de contrato", vencimento: somarMeses(dataSolicitacao, k), valor: mensal });
    }
  }
  return {
    completo: !!inicio && (vig > 0 || c.prazo_indeterminado === true),
    dataSolicitacao, vigenciaFim,
    mesesCumpridos: inicio ? mesesEntre(inicio, dataSolicitacao) : 0,
    dentroVigencia, taxa, avisoDias: aviso, dataCorte, mensalidadesAviso,
    cancelar, novos,
    totalAcerto: r2(novos.reduce((s, n) => s + n.valor, 0)),
  };
}

/** Diretriz: motivo externo com NPS < 7 pede validação rápida do gestor. */
export const precisaValidarGestor = (motivo: string, nps: number | null) =>
  (motivo === "corte_orcamento" || motivo === "troca_sindico") && nps !== null && nps < 7;

export type Diagnostico = {
  respondente_nome: string; respondente_cargo: string; contato: string;
  motivo: string; motivo_outro: string; areas_falha: string[]; pilares: Record<string, string>;
  decisao: "" | "definitiva" | "avaliando"; sugestao: string; nps: number | null; aceite_custos: boolean;
};
export const diagnosticoVazio = (): Diagnostico => ({
  respondente_nome: "", respondente_cargo: "", contato: "", motivo: "", motivo_outro: "",
  areas_falha: [], pilares: {}, decisao: "", sugestao: "", nps: null, aceite_custos: false,
});

/** Lista os campos obrigatórios que faltam (mesma regra validada no banco). */
export function faltasDiagnostico(d: Diagnostico): string[] {
  const f: string[] = [];
  if (!d.respondente_nome.trim()) f.push("Seu nome");
  if (!d.respondente_cargo) f.push("Cargo");
  if (!d.contato.trim()) f.push("E-mail ou WhatsApp");
  if (!d.motivo) f.push("Motivo principal");
  if (d.motivo === "outro" && !d.motivo_outro.trim()) f.push("Especifique o motivo");
  if (PILARES.some((p) => !d.pilares[p.value])) f.push("Avaliação dos pilares");
  if (!d.decisao) f.push("Decisão definitiva ou em avaliação");
  if (d.nps === null || d.nps < 0 || d.nps > 10) f.push("Nota de 0 a 10");
  if (!d.aceite_custos) f.push("Ciência das condições contratuais");
  return f;
}

/** "Não houve falha" é exclusiva: marcar uma falha a remove, e vice-versa. */
export function alternarArea(atual: string[], v: string): string[] {
  if (atual.includes(v)) return atual.filter((x) => x !== v);
  if (v === "nenhuma") return ["nenhuma"];
  return [...atual.filter((x) => x !== "nenhuma"), v];
}

export function payloadDiagnostico(d: Diagnostico) {
  const m = MOTIVOS.find((x) => x.value === d.motivo);
  return {
    ...d,
    classificacao: m?.classificacao ?? null,
    origem_causa: m?.origem ?? null,
    validar_gestor: precisaValidarGestor(d.motivo, d.nps),
  };
}

/** Links públicos sempre no domínio oficial, nunca no endereço de preview. */
export function linkRescisao(token: string, origem?: string) {
  const o = origem ?? (typeof window !== "undefined" ? window.location.origin : "");
  const oficial = /atendeai\.co$/i.test(new URL(o || "https://atendeai.co").hostname);
  return `${oficial ? o : "https://atendeai.co"}/rescisao/${token}`;
}
