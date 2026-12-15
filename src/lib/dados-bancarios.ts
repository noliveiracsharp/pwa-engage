/** Dados bancários e Pix de um fornecedor (folha via Pix, prestadores). Regras puras, espelhadas em
 *  supabase/sql/conectcon-parceiros-bancario.sql. O dado é guardado por empresa, nunca no cadastro compartilhado. */
import { digitsOnly, formatCpfCnpj, isValidCpfCnpj } from "@/lib/input-masks";

export type TipoPix = "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";
export const TIPOS_PIX: { value: TipoPix; label: string }[] = [
  { value: "telefone", label: "Celular" },
  { value: "aleatoria", label: "Chave aleatória" },
  { value: "cnpj", label: "CNPJ" },
  { value: "cpf", label: "CPF" },
  { value: "email", label: "E-mail" },
];
export const TIPOS_CONTA = [
  { value: "corrente", label: "Conta corrente" },
  { value: "pagamento", label: "Conta de pagamento" },
  { value: "poupanca", label: "Conta poupança" },
  { value: "salario", label: "Conta salário" },
];

/** Bancos mais usados (código de compensação). "000" permite digitar o nome de outra instituição. */
export const BANCOS_BR = [
  { codigo: "085", nome: "Ailos" },
  { codigo: "003", nome: "Banco da Amazônia" },
  { codigo: "001", nome: "Banco do Brasil" },
  { codigo: "004", nome: "Banco do Nordeste" },
  { codigo: "077", nome: "Banco Inter" },
  { codigo: "212", nome: "Banco Original" },
  { codigo: "623", nome: "Banco Pan" },
  { codigo: "021", nome: "Banestes" },
  { codigo: "041", nome: "Banrisul" },
  { codigo: "318", nome: "BMG" },
  { codigo: "237", nome: "Bradesco" },
  { codigo: "070", nome: "BRB" },
  { codigo: "208", nome: "BTG Pactual" },
  { codigo: "655", nome: "BV" },
  { codigo: "336", nome: "C6 Bank" },
  { codigo: "104", nome: "Caixa Econômica Federal" },
  { codigo: "403", nome: "Cora" },
  { codigo: "364", nome: "Efí (Gerencianet)" },
  { codigo: "341", nome: "Itaú" },
  { codigo: "323", nome: "Mercado Pago" },
  { codigo: "389", nome: "Mercantil do Brasil" },
  { codigo: "536", nome: "Neon" },
  { codigo: "260", nome: "Nubank" },
  { codigo: "290", nome: "PagBank" },
  { codigo: "380", nome: "PicPay" },
  { codigo: "422", nome: "Safra" },
  { codigo: "033", nome: "Santander" },
  { codigo: "756", nome: "Sicoob" },
  { codigo: "748", nome: "Sicredi" },
  { codigo: "197", nome: "Stone" },
  { codigo: "136", nome: "Unicred" },
  { codigo: "000", nome: "Outro banco" },
];

export type DadosBancarios = {
  pix_tipo: TipoPix | "";
  pix_chave: string;
  banco_codigo: string;
  banco_nome: string;
  agencia: string;
  conta: string;
  conta_tipo: string;
  favorecido_nome: string;
  favorecido_documento: string;
};
export const BANCARIO_VAZIO: DadosBancarios = {
  pix_tipo: "", pix_chave: "", banco_codigo: "", banco_nome: "", agencia: "", conta: "", conta_tipo: "",
  favorecido_nome: "", favorecido_documento: "",
};
const CAMPOS = Object.keys(BANCARIO_VAZIO) as (keyof DadosBancarios)[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Celular sem o 55 do país: DDD + número (10 ou 11 dígitos). */
function celularNacional(chave: string): string {
  const d = digitsOnly(chave);
  return d.length >= 12 && d.startsWith("55") ? d.slice(2) : d;
}

/** Chave no formato que o banco aceita ao colar: é o que fica gravado e o que o botão copia. */
export function chavePixNormalizada(tipo: TipoPix | "", chave: string): string {
  const c = chave.trim();
  if (!c) return "";
  if (tipo === "cpf" || tipo === "cnpj") return digitsOnly(c);
  if (tipo === "telefone") return `+55${celularNacional(c)}`;
  if (tipo === "email") return c.toLowerCase();
  if (tipo === "aleatoria") {
    const h = c.toLowerCase().replace(/[^0-9a-f]/g, "");
    return h.length === 32 ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : c.toLowerCase();
  }
  return c;
}

/** Chave como a pessoa lê na tela. */
export function chavePixExibir(tipo: TipoPix | "", chave: string): string {
  const n = chavePixNormalizada(tipo, chave);
  if (tipo === "cpf" || tipo === "cnpj") return formatCpfCnpj(n);
  if (tipo === "telefone") {
    const d = celularNacional(n);
    return d.length < 10 ? n : `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
  }
  return n;
}

export const rotuloTipoPix = (tipo: unknown) => TIPOS_PIX.find((t) => t.value === tipo)?.label ?? "Pix";

/** Chave em branco é permitida (fornecedor sem Pix). Devolve a mensagem do erro ou null. */
export function erroChavePix(tipo: TipoPix | "", chave: string): string | null {
  if (!chave.trim()) return null;
  if (!tipo) return "Escolha o tipo da chave Pix.";
  const n = chavePixNormalizada(tipo, chave);
  if (tipo === "cpf") return n.length === 11 && isValidCpfCnpj(n) ? null : "Chave Pix: CPF inválido.";
  if (tipo === "cnpj") return n.length === 14 && isValidCpfCnpj(n) ? null : "Chave Pix: CNPJ inválido.";
  if (tipo === "email") return /^\S+@\S+\.\S+$/.test(n) && n.length <= 77 ? null : "Chave Pix: e-mail inválido.";
  if (tipo === "telefone") return /^\+55\d{10,11}$/.test(n) ? null : "Chave Pix: informe o celular com DDD.";
  return UUID.test(n) ? null : "Chave Pix: a chave aleatória tem 32 letras e números.";
}

/** Limpa espaços, normaliza a chave e descarta um banco escolhido sem agência nem conta. */
export function limparBancario(d: DadosBancarios): DadosBancarios {
  const chave = chavePixNormalizada(d.pix_tipo, d.pix_chave);
  const temConta = Boolean(d.agencia.trim() || d.conta.trim());
  const outro = d.banco_codigo === "000";
  return {
    pix_tipo: chave ? d.pix_tipo : "",
    pix_chave: chave,
    banco_codigo: temConta ? d.banco_codigo : "",
    banco_nome: !temConta ? "" : outro ? d.banco_nome.trim() : BANCOS_BR.find((b) => b.codigo === d.banco_codigo)?.nome ?? d.banco_nome.trim(),
    agencia: d.agencia.trim(),
    conta: d.conta.trim(),
    conta_tipo: temConta ? d.conta_tipo : "",
    favorecido_nome: d.favorecido_nome.trim(),
    favorecido_documento: digitsOnly(d.favorecido_documento),
  };
}

/** Valida o conjunto antes de gravar. Devolve a mensagem do erro ou null. */
export function erroDadosBancarios(d: DadosBancarios): string | null {
  const pix = erroChavePix(d.pix_tipo, d.pix_chave);
  if (pix) return pix;
  const l = limparBancario(d);
  if (l.agencia || l.conta) {
    if (!l.banco_codigo || !l.agencia || !l.conta) return "Informe banco, agência e conta, ou deixe os três em branco.";
    if (l.banco_codigo === "000" && !l.banco_nome) return "Informe o nome do banco.";
  }
  const doc = l.favorecido_documento;
  if (doc && (!(doc.length === 11 || doc.length === 14) || !isValidCpfCnpj(doc))) return "CPF/CNPJ do favorecido inválido.";
  return null;
}

export const temPix = (d: DadosBancarios | null | undefined): d is DadosBancarios => Boolean(d?.pix_chave);
export const temConta = (d: DadosBancarios | null | undefined): d is DadosBancarios => Boolean(d?.agencia && d.conta);

/** "077 — Banco Inter • Ag. 0001 • Conta corrente 12345-6" */
export function linhaConta(d: DadosBancarios): string {
  if (!temConta(d)) return "";
  const banco = [d.banco_codigo && d.banco_codigo !== "000" ? d.banco_codigo : "", d.banco_nome].filter(Boolean).join(" — ");
  const tipo = TIPOS_CONTA.find((t) => t.value === d.conta_tipo)?.label ?? "Conta";
  return [banco, `Ag. ${d.agencia}`, `${tipo} ${d.conta}`].filter(Boolean).join(" • ");
}

/** Lê a resposta do banco (jsonb ou linha) sem confiar no formato. */
export function dadosBancariosDe(v: unknown): DadosBancarios {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const d = { ...BANCARIO_VAZIO };
  for (const k of CAMPOS) if (k !== "pix_tipo") d[k] = o[k] == null ? "" : String(o[k]);
  const tipo = String(o["pix_tipo"] ?? "");
  d.pix_tipo = TIPOS_PIX.some((t) => t.value === tipo) ? (tipo as TipoPix) : "";
  return d;
}

export const SCRIPT_BANCARIO = "conectcon-parceiros-bancario.sql";
/** Traduz o erro do banco para quem está na tela. */
export function erroBancario(msg: string): string {
  return /fn_parceiros?_bancario|schema cache|does not exist|PGRST202/i.test(msg)
    ? `Os dados bancários ainda não foram instalados no banco. Rode o script ${SCRIPT_BANCARIO} no SQL Editor.`
    : msg || "Não foi possível gravar os dados bancários.";
}
