/** Painel da Carteira: leitura da resposta de fn_carteira_painel e regras puras da tela. */

export type Contato = { nome: string; email: string; celular: string };
/** descricao: texto de "Descrição padrão na Oferta" do serviço, já sem formatação. cor: #RRGGBB do plano ("" = padrão). */
export type ColunaCarteira = { itemId: string; nome: string; papel: "plano" | "servico"; descricao: string; cor: string };
export type ClienteCarteira = {
  id: string;
  nome: string;
  fantasia: string;
  classificacao: string;
  endereco: string;
  cidade: string;
  uf: string;
  telefone: string;
  email: string;
  revendedor: string;
  sindico: Contato | null;
  gerente: Contato | null;
  /** item → número da Oferta que contratou o serviço. */
  ativos: Record<string, string>;
  pendentes: string[];
  laudo: string;
};
export type PainelCarteira = { fornecedora: boolean; gestor: boolean; colunas: ColunaCarteira[]; clientes: ClienteCarteira[] };
export type EstadoServico = "ativo" | "pendente" | "desligado";
export type SituacaoDemanda = "pendente" | "em_oferta" | "concluida" | "descartada";
export type DemandaCarteira = {
  id: string;
  clienteId: string;
  cliente: string;
  itemId: string;
  servico: string;
  solicitante: string;
  solicitanteEmpresa: string;
  observacao: string;
  criadaEm: string;
  motivo: string;
  ofertaId: string;
  ofertaNumero: string;
  podeResolver: boolean;
  situacao: SituacaoDemanda;
};

const txt = (v: unknown) => (v == null ? "" : String(v).trim());
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Cores prontas para os planos; qualquer outra entra pelo código #RRGGBB. */
export const PALETA_PLANO: { nome: string; cor: string }[] = [
  { nome: "Roxo", cor: "#7C3AED" }, { nome: "Azul", cor: "#2563EB" }, { nome: "Grafite", cor: "#475569" }, { nome: "Verde", cor: "#059669" },
  { nome: "Âmbar", cor: "#D97706" }, { nome: "Laranja", cor: "#EA580C" }, { nome: "Rosa", cor: "#DB2777" }, { nome: "Ciano", cor: "#0891B2" },
];

/** Cor do plano normalizada (#RRGGBB maiúsculo, aceita #RGB e sem "#"); "" quando não é uma cor válida. */
export function corPlano(v: unknown): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(txt(v));
  if (!m?.[1]) return "";
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${h.toUpperCase()}`;
}

/** Texto legível sobre a cor do plano: branco ou escuro, o que der mais contraste. */
export function textoSobreCor(cor: string): "#FFFFFF" | "#111827" {
  const c = corPlano(cor);
  if (!c) return "#111827";
  const canal = (i: number) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5);
  // contraste com branco (1.05/(l+0.05)) contra o escuro #111827 (luminância ~0.0105)
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0605 ? "#FFFFFF" : "#111827";
}

function contato(v: unknown): Contato | null {
  const o = obj(v);
  const c = { nome: txt(o["nome"]), email: txt(o["email"]), celular: txt(o["celular"]) };
  return c.nome || c.email || c.celular ? c : null;
}

export function lerPainel(dados: unknown): PainelCarteira {
  const d = obj(dados);
  return {
    fornecedora: d["fornecedora"] === true,
    gestor: d["gestor"] === true,
    colunas: lista(d["colunas"]).map((c) => {
      const o = obj(c);
      return { itemId: txt(o["item_id"]), nome: txt(o["nome"]), papel: o["papel"] === "plano" ? "plano" as const : "servico" as const, descricao: txt(o["descricao"]), cor: o["papel"] === "plano" ? corPlano(o["cor"]) : "" };
    }).filter((c) => c.itemId),
    clientes: lista(d["clientes"]).map((c) => {
      const o = obj(c);
      const contatos = obj(o["contatos"]);
      return {
        id: txt(o["id"]), nome: txt(o["nome"]), fantasia: txt(o["fantasia"]), classificacao: txt(o["classificacao"]),
        endereco: txt(o["endereco"]), cidade: txt(o["cidade"]), uf: txt(o["uf"]), telefone: txt(o["telefone"]), email: txt(o["email"]),
        revendedor: txt(o["revendedor"]), sindico: contato(contatos["sindico"]), gerente: contato(contatos["gerente"]),
        ativos: Object.fromEntries(Object.entries(obj(o["ativos"])).map(([k, v]) => [k, txt(v)])),
        pendentes: lista(o["pendentes"]).map(txt).filter(Boolean),
        laudo: txt(o["laudo"]).slice(0, 10),
      };
    }).filter((c) => c.id),
  };
}

const SITUACOES: SituacaoDemanda[] = ["pendente", "em_oferta", "concluida", "descartada"];
export function lerDemandas(dados: unknown): DemandaCarteira[] {
  return lista(dados).map((x) => {
    const o = obj(x);
    const s = txt(o["situacao"]) as SituacaoDemanda;
    return {
      id: txt(o["id"]), clienteId: txt(o["cliente_id"]), cliente: txt(o["cliente"]), itemId: txt(o["item_id"]), servico: txt(o["servico"]),
      solicitante: txt(o["solicitante"]), solicitanteEmpresa: txt(o["solicitante_empresa"]), observacao: txt(o["observacao"]),
      criadaEm: txt(o["criada_em"]), motivo: txt(o["motivo"]), ofertaId: txt(o["oferta_id"]), ofertaNumero: txt(o["oferta_numero"]),
      podeResolver: o["pode_resolver"] === true, situacao: SITUACOES.includes(s) ? s : "pendente",
    };
  }).filter((d) => d.id);
}

export const ROTULO_SITUACAO: Record<SituacaoDemanda, string> = {
  pendente: "Aguardando Oferta", em_oferta: "Oferta em andamento", concluida: "Contratado", descartada: "Descartada",
};

/** Nome exibido: nome fantasia quando existe, senão a razão social. */
export const nomeCliente = (c: Pick<ClienteCarteira, "nome" | "fantasia">) => c.fantasia || c.nome || "—";

/** Contratado vence pedido em aberto: um serviço ativo nunca aparece como pendente. */
export function estadoServico(c: Pick<ClienteCarteira, "ativos" | "pendentes">, itemId: string): EstadoServico {
  if (itemId in c.ativos) return "ativo";
  return c.pendentes.includes(itemId) ? "pendente" : "desligado";
}

/** Planos contratados pelo cliente, na ordem das colunas. */
export function planosDoCliente(c: Pick<ClienteCarteira, "ativos">, colunas: ColunaCarteira[]): ColunaCarteira[] {
  return colunas.filter((k) => k.papel === "plano" && k.itemId in c.ativos);
}

export type FiltroCarteira = { busca: string; classificacao: string; plano: string };
export const SEM_PLANO = "__sem__";
export const SEM_CLASSIFICACAO = "__sem_class__";
export const FILTRO_VAZIO: FiltroCarteira = { busca: "", classificacao: "todos", plano: "todos" };
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function filtrarCarteira(clientes: ClienteCarteira[], colunas: ColunaCarteira[], f: FiltroCarteira): ClienteCarteira[] {
  const q = semAcento(f.busca.trim());
  return clientes.filter((c) => {
    if (q && !semAcento([c.nome, c.fantasia, c.cidade, c.classificacao, c.revendedor, c.sindico?.nome ?? ""].join(" ")).includes(q)) return false;
    if (f.classificacao === SEM_CLASSIFICACAO ? c.classificacao !== "" : f.classificacao !== "todos" && c.classificacao !== f.classificacao) return false;
    if (f.plano === SEM_PLANO) return planosDoCliente(c, colunas).length === 0;
    return f.plano === "todos" || f.plano in c.ativos;
  });
}

export type ResumoCarteira = {
  clientes: number;
  comPlano: number;
  porColuna: { itemId: string; nome: string; papel: "plano" | "servico"; ativos: number; pct: number }[];
  pedidos: number;
};

export function resumoCarteira(clientes: ClienteCarteira[], colunas: ColunaCarteira[]): ResumoCarteira {
  const n = clientes.length;
  return {
    clientes: n,
    comPlano: clientes.filter((c) => planosDoCliente(c, colunas).length > 0).length,
    porColuna: colunas.map((k) => {
      const ativos = clientes.filter((c) => k.itemId in c.ativos).length;
      return { itemId: k.itemId, nome: k.nome, papel: k.papel, ativos, pct: n ? Math.round((ativos / n) * 100) : 0 };
    }),
    pedidos: clientes.reduce((s, c) => s + c.pendentes.filter((p) => !(p in c.ativos)).length, 0),
  };
}

/** Todas as demandas visíveis em aberto, inclusive as enviadas pelo revendedor. */
export const demandasPendentes = (d: DemandaCarteira[]) => d.filter((x) => x.situacao === "pendente" || x.situacao === "em_oferta").length;

/** Mensagem para o usuário; script ainda não instalado tem orientação própria. */
export function erroCarteira(e: unknown): string {
  const o = obj(e);
  const msg = txt(o["message"]) || (e instanceof Error ? e.message : "");
  const code = txt(o["code"]);
  if (code === "PGRST202" || code === "42883" || /could not find the function|schema cache|does not exist/i.test(msg)) {
    return "O Painel da Carteira ainda não foi instalado no banco. Rode o script conectcon-painel-carteira.sql.";
  }
  return msg || "Não foi possível concluir. Tente novamente.";
}
