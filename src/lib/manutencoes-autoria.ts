/** Regras puras de autoria das manutenções: técnico apontado, quem registrou e ordens da prestadora. */
import type { Row } from "@/lib/row";

/** Script que cria as colunas e a consulta usadas aqui. */
export const SCRIPT_AUTORIA = "conectcon-manutencoes-tecnico-prestadora.sql";

const t = (v: unknown) => {
  const s = String(v ?? "").trim();
  return s === "null" || s === "undefined" ? "" : s;
};

/** Técnico que executa: o nome gravado na ordem ou, em ordens antigas, o usuário apontado. Nunca quem registrou. */
export function tecnicoDaOrdem(os: Row | null | undefined, nomeUsuario?: (id: string) => string | undefined): string {
  if (!os) return "";
  const id = t(os["tecnico_usuario_id"]);
  return (id && t(nomeUsuario?.(id))) || t(os["tecnico_nome"]);
}

/** Ordem nova sempre grava o técnico exibido, inclusive o herdado do rascunho do plano; edição preserva o inalterado. */
export function deveGravarTecnico(novo: boolean, tecnico: string | null, registro: Row): boolean {
  return novo || (tecnico ?? "") !== tecnicoDaOrdem(registro);
}

/** Texto de quem montou o registro. Ordens antigas (sem autoria) devolvem vazio em vez de um palpite. */
export function registroDaOrdem(os: Row | null | undefined, formatar: (iso: string) => string = (x) => x): string {
  if (!os) return "";
  const nome = t(os["criado_por_nome"]);
  const quando = t(os["created_at"]) ? ` em ${formatar(t(os["created_at"]))}` : "";
  if (t(os["plano_id"])) return nome ? `Plano preventivo registrado por ${nome}` : "Gerada pelo plano preventivo";
  if (nome) return `Registrada por ${nome}${quando}`;
  return t(os["solicitante"]) && !t(os["criado_por"]) ? `Aberta por ${t(os["solicitante"])}${quando}` : "";
}

/** Ordem aberta por outra empresa (prestadora) para o condomínio: só consulta. */
export const ehDaPrestadora = (os: Row | null | undefined) => !!os && t(os["prestadora_id"]) !== "";

/** Quem executa, para listas e relatórios: técnico e, nas ordens da prestadora, a empresa. */
export function executorDaOrdem(os: Row): string {
  const tec = tecnicoDaOrdem(os), emp = t(os["prestadora_nome"]);
  return emp ? (tec ? `${emp} · ${tec}` : emp) : tec;
}

/** Junta as ordens do condomínio às da prestadora, sem repetir a mesma ordem. */
export function juntarOrdens(proprias: Row[], prestadoras: Row[]): Row[] {
  const ids = new Set(proprias.map((r) => t(r["id"])));
  return [...proprias, ...prestadoras.filter((r) => t(r["id"]) && !ids.has(t(r["id"])))];
}

/** Sugestões de técnico: nomes já usados e pessoas da gestão, sem repetir, em ordem alfabética. */
export function sugestoesTecnico(...listas: unknown[][]): string[] {
  const m = new Map<string, string>();
  for (const l of listas) for (const x of l) { const n = t(x); if (n) m.set(n.toLocaleLowerCase("pt-BR"), n); }
  return [...m.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** O banco ainda não tem a coluna (script não aplicado)? */
export const semColuna = (erro: { message?: string | null; code?: string | null } | null | undefined, coluna: string) =>
  !!erro && (/PGRST204|42703/.test(String(erro.code ?? "")) || /column|coluna/i.test(String(erro.message ?? ""))) && String(erro.message ?? "").includes(coluna);
