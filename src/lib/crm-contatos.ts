/**
 * Regras puras dos contatos do CRM (pessoas do cliente) e das mensagens automáticas.
 * Espelhadas em supabase/sql/conectcon-crm-consolidado.sql — mantenha as duas iguais.
 */
export const CARGOS_CRM = [
  "Administrador", "Compras", "Conselheiro", "Diretor", "Financeiro", "Gerente", "Gerente predial", "Integrador",
  "Porteiro", "Proprietário", "Síndico", "Subsíndico", "Supervisor", "Técnico", "Zelador",
] as const;
export const CARGO_OUTRO = "Outro";

export const DIAS_RELACIONAMENTO_PADRAO = 90;
export const DIAS_RELACIONAMENTO_MIN = 7;
export const DIAS_RELACIONAMENTO_MAX = 730;
export const MENSAGEM_MAX = 1000;

export const MENSAGEM_ANIVERSARIO_PADRAO =
  "Olá, {nome}! A equipe da {empresa} deseja a você um feliz aniversário, com muita saúde e sucesso!";
export const MENSAGEM_RELACIONAMENTO_PADRAO =
  "Olá, {nome}, tudo bem? Aqui é da {empresa}. Passando para saber como estão os serviços no {cliente} e se podemos ajudar em algo.";

export const VARIAVEIS_MENSAGEM = [
  { chave: "{nome}", descricao: "primeiro nome do contato" },
  { chave: "{nome_completo}", descricao: "nome completo do contato" },
  { chave: "{cliente}", descricao: "nome do cliente" },
  { chave: "{empresa}", descricao: "nome da sua empresa" },
] as const;

export type CanalContato = "auto" | "whatsapp" | "email";
export type ContatoCrm = {
  id: string;
  nome: string;
  cargo: string;
  telefone: string | null;
  email: string | null;
  principal: boolean;
  data_nascimento: string | null;
  canal: CanalContato;
  aniversario_ativo: boolean;
  aniversario_mensagem: string | null;
  relacionamento_ativo: boolean;
  relacionamento_mensagem: string | null;
  relacionamento_dias: number;
  relacionamento_desde: string | null;
  relacionamento_ultimo_em: string | null;
  relacionamento_proximo: string | null;
  observacao: string | null;
  ativo: boolean;
  ultimos: Partial<Record<"aniversario" | "relacionamento", { status: string; canal: string | null; erro: string | null; em: string | null }>>;
};
export type FormContato = {
  nome: string;
  cargo: string;
  telefone: string;
  email: string;
  principal: boolean;
  data_nascimento: string;
  canal: CanalContato;
  aniversario_ativo: boolean;
  aniversario_mensagem: string;
  relacionamento_ativo: boolean;
  relacionamento_mensagem: string;
  relacionamento_dias: number;
  observacao: string;
  ativo: boolean;
};
export type ReguaCrm = {
  ativo: boolean;
  hora_envio: number;
  aniversario_mensagem: string;
  relacionamento_mensagem: string;
  relacionamento_dias: number;
  empresa_nome: string;
  pode_alterar: boolean;
  envio_disponivel: boolean;
};

export const REGUA_PADRAO: ReguaCrm = {
  ativo: true, hora_envio: 9, aniversario_mensagem: MENSAGEM_ANIVERSARIO_PADRAO,
  relacionamento_mensagem: MENSAGEM_RELACIONAMENTO_PADRAO, relacionamento_dias: DIAS_RELACIONAMENTO_PADRAO,
  empresa_nome: "", pode_alterar: false, envio_disponivel: false,
};

const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function partes(iso: string | null | undefined): [number, number, number] | null {
  const m = ISO.exec(String(iso ?? "").slice(0, 10));
  if (!m) return null;
  const a = Number(m[1]), me = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(a, me - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === me - 1 && dt.getUTCDate() === d ? [a, me, d] : null;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const bissexto = (ano: number) => (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;

/** Dia de hoje em São Paulo (aaaa-mm-dd), o mesmo calendário usado pelo agendamento no banco. */
export function hojeSaoPaulo(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

/** dd/mm/aaaa de uma data ISO, sem conversão de fuso. */
export function dataBr(dataIso: string | null | undefined): string {
  const p = partes(dataIso);
  return p ? `${String(p[2]).padStart(2, "0")}/${String(p[1]).padStart(2, "0")}/${p[0]}` : "";
}

/** Soma dias a uma data ISO (aaaa-mm-dd), sem depender do fuso do aparelho. */
export function somarDias(dataIso: string, dias: number): string | null {
  const p = partes(dataIso);
  if (!p) return null;
  return iso(new Date(Date.UTC(p[0], p[1] - 1, p[2] + dias)));
}

/** Aniversário cai neste dia? 29/02 é comemorado em 28/02 nos anos sem 29/02. */
export function aniversarioEm(nascimento: string | null | undefined, dia: string): boolean {
  const n = partes(nascimento), h = partes(dia);
  if (!n || !h) return false;
  if (n[1] === h[1] && n[2] === h[2]) return true;
  return n[1] === 2 && n[2] === 29 && h[1] === 2 && h[2] === 28 && !bissexto(h[0]);
}

/** Próximo aniversário a partir de `hoje` (inclusive). */
export function proximoAniversario(nascimento: string | null | undefined, hoje: string): string | null {
  const n = partes(nascimento), h = partes(hoje);
  if (!n || !h) return null;
  for (const ano of [h[0], h[0] + 1]) {
    const dia = n[1] === 2 && n[2] === 29 && !bissexto(ano) ? 28 : n[2];
    const data = iso(new Date(Date.UTC(ano, n[1] - 1, dia)));
    if (data >= hoje.slice(0, 10)) return data;
  }
  return null;
}

/** Próximo relacionamento: último envio (ou o dia em que foi ligado) + X dias; sábado e domingo passam para segunda. */
export function proximoRelacionamento(desde: string | null | undefined, ultimo: string | null | undefined, dias: number): string | null {
  const base = partes(ultimo) ? String(ultimo).slice(0, 10) : partes(desde) ? String(desde).slice(0, 10) : null;
  if (!base) return null;
  const alvo = somarDias(base, Math.max(Math.trunc(Number(dias)) || DIAS_RELACIONAMENTO_PADRAO, 1));
  if (!alvo) return null;
  const sem = new Date(`${alvo}T00:00:00Z`).getUTCDay();
  return sem === 6 ? somarDias(alvo, 2) : sem === 0 ? somarDias(alvo, 1) : alvo;
}

/** Canal que será usado: WhatsApp quando há telefone; e-mail quando não há. `null` = sem destino. */
export function canalEfetivo(c: { canal: CanalContato; telefone?: string | null; email?: string | null }): "whatsapp" | "email" | null {
  const fone = digitos(c.telefone).length >= 10, mail = EMAIL.test(String(c.email ?? "").trim());
  if (c.canal === "whatsapp") return fone ? "whatsapp" : null;
  if (c.canal === "email") return mail ? "email" : null;
  return fone ? "whatsapp" : mail ? "email" : null;
}

/** Texto final: mensagem do contato, senão a padrão da empresa, senão a de fábrica; com as variáveis trocadas. */
export function montarMensagem(
  modelos: (string | null | undefined)[],
  v: { nome: string; cliente?: string | null; empresa?: string | null },
): string {
  const modelo = modelos.map((m) => String(m ?? "").trim()).find(Boolean) ?? "";
  const nome = v.nome.trim();
  return modelo
    .replaceAll("{nome_completo}", nome)
    .replaceAll("{nome}", nome.split(" ")[0] ?? "")
    .replaceAll("{empresa}", String(v.empresa ?? "").trim())
    .replaceAll("{cliente}", String(v.cliente ?? "").trim());
}

/** Primeira pendência do formulário, na ordem dos campos; `null` = pode gravar. */
export function erroContato(f: FormContato, hoje: string): string | null {
  if (f.nome.trim().length < 2) return "Informe o nome do contato.";
  if (f.cargo.trim().length < 2) return "Informe o cargo do contato.";
  const fone = digitos(f.telefone);
  if (fone && (fone.length < 10 || fone.length > 15)) return "Telefone incompleto.";
  const mail = f.email.trim();
  if (mail && !EMAIL.test(mail)) return "E-mail inválido.";
  if (f.data_nascimento) {
    if (!partes(f.data_nascimento)) return "Data de nascimento inválida.";
    if (f.data_nascimento > hoje || f.data_nascimento < "1900-01-01") return "Data de nascimento inválida.";
  }
  if (f.aniversario_ativo && !f.data_nascimento) return "Informe a data de nascimento para enviar a mensagem de aniversário.";
  const automatico = f.aniversario_ativo || f.relacionamento_ativo;
  if (automatico && !fone && !mail) return "Informe telefone ou e-mail para as mensagens automáticas.";
  if (automatico && f.canal === "whatsapp" && !fone) return "Informe o telefone para enviar por WhatsApp.";
  if (automatico && f.canal === "email" && !mail) return "Informe o e-mail para enviar por e-mail.";
  const dias = Number(f.relacionamento_dias);
  if (!Number.isInteger(dias) || dias < DIAS_RELACIONAMENTO_MIN || dias > DIAS_RELACIONAMENTO_MAX)
    return `Informe a frequência entre ${DIAS_RELACIONAMENTO_MIN} e ${DIAS_RELACIONAMENTO_MAX} dias.`;
  if (f.aniversario_mensagem.length > MENSAGEM_MAX || f.relacionamento_mensagem.length > MENSAGEM_MAX)
    return `A mensagem pode ter até ${MENSAGEM_MAX} caracteres.`;
  return null;
}

export function formVazio(regua: Pick<ReguaCrm, "relacionamento_dias">): FormContato {
  return {
    nome: "", cargo: "", telefone: "", email: "", principal: false, data_nascimento: "", canal: "auto",
    aniversario_ativo: false, aniversario_mensagem: "", relacionamento_ativo: false, relacionamento_mensagem: "",
    relacionamento_dias: regua.relacionamento_dias || DIAS_RELACIONAMENTO_PADRAO, observacao: "", ativo: true,
  };
}

export function formDoContato(c: ContatoCrm): FormContato {
  return {
    nome: c.nome, cargo: c.cargo, telefone: c.telefone ?? "", email: c.email ?? "", principal: c.principal,
    data_nascimento: c.data_nascimento ?? "", canal: c.canal, aniversario_ativo: c.aniversario_ativo,
    aniversario_mensagem: c.aniversario_mensagem ?? "", relacionamento_ativo: c.relacionamento_ativo,
    relacionamento_mensagem: c.relacionamento_mensagem ?? "", relacionamento_dias: c.relacionamento_dias,
    observacao: c.observacao ?? "", ativo: c.ativo,
  };
}

/** Opções do seletor de cargo: lista de fábrica + cargos já usados na empresa, sem repetir por acento/caixa. */
export function opcoesCargo(usados: string[], atual?: string): string[] {
  const chave = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const mapa = new Map<string, string>();
  for (const c of [...CARGOS_CRM, ...usados, atual ?? ""]) {
    const t = c.trim();
    if (t && chave(t) !== chave(CARGO_OUTRO) && !mapa.has(chave(t))) mapa.set(chave(t), t);
  }
  return [...mapa.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Papel comercial do cadastro: lead é um cliente em prospecção. */
export function papelComercial(r: { is_cliente?: unknown; is_fornecedor?: unknown }, lead: boolean): string {
  const p = [r.is_cliente === true ? (lead ? "Lead" : "Cliente") : "", r.is_fornecedor === true ? "Fornecedor" : ""].filter(Boolean);
  return p.join(" / ") || "—";
}

/** Filtro "Tipo" da lista: Clientes não inclui leads; Leads são clientes marcados como lead. */
export function passaPapel(filtro: string, r: { is_cliente?: unknown; is_fornecedor?: unknown }, lead: boolean): boolean {
  if (filtro === "cliente") return r.is_cliente === true && !lead;
  if (filtro === "lead") return r.is_cliente === true && lead;
  if (filtro === "fornecedor") return r.is_fornecedor === true;
  return true;
}
