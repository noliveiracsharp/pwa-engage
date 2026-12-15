/** Funções (telas) que um serviço recorrente libera — regras puras, testadas em plano-funcoes.test.ts. */
import { verticalDaRota } from "@/lib/perfil-vertical";

type Row = Record<string, unknown>;
export type VerticalPlano = "condominio" | "geral";

export type NoFuncao = { id: string; label: string; path: string; depth: number; ancestrais: string[]; descendentes: string[] };
export type GrupoFuncoes = { vertical: VerticalPlano; titulo: string; nos: NoFuncao[] };

export const TITULO_VERTICAL_PLANO: Record<VerticalPlano, string> = {
  condominio: "Condomínios",
  geral: "Administradora e corporativo",
};

export const SCRIPT_PLANOS = "conectcon-planos-funcoes.sql";
export const SCRIPT_SITE = "conectcon-planos-site.sql";
export const TIPO_RECORRENTE = "Serviço Recorrente";

const s = (v: unknown) => (v == null ? "" : String(v));
const alfa = (a: Row, b: Row) => s(a["descricao"]).localeCompare(s(b["descricao"]), "pt-BR");

/**
 * Árvore das funções ativas, separada por vertical (a da função raiz) e em ordem alfabética.
 * Uma função filha de pai inativo ou inexistente aparece como raiz, para nunca sumir da escolha.
 */
export function gruposFuncoesPlano(funcoes: Row[]): GrupoFuncoes[] {
  const ativas = funcoes.filter((f) => f["status"] !== false && s(f["id"]));
  const ids = new Set(ativas.map((f) => s(f["id"])));
  const paiDe = (f: Row) => { const p = s(f["funcoes_pai_id"]); return p && p !== s(f["id"]) && ids.has(p) ? p : ""; };
  const filhos = new Map<string, Row[]>();
  for (const f of ativas) { const p = paiDe(f); filhos.set(p, [...(filhos.get(p) ?? []), f]); }

  const grupos: Record<VerticalPlano, NoFuncao[]> = { condominio: [], geral: [] };
  const visitar = (f: Row, depth: number, ancestrais: string[], destino: NoFuncao[], vistos: Set<string>): string[] => {
    const id = s(f["id"]);
    if (vistos.has(id)) return [];
    vistos.add(id);
    const no: NoFuncao = { id, label: s(f["descricao"]) || s(f["path"]) || "Função", path: s(f["path"]), depth, ancestrais, descendentes: [] };
    destino.push(no);
    for (const filho of [...(filhos.get(id) ?? [])].sort(alfa)) {
      no.descendentes.push(...visitar(filho, depth + 1, [...ancestrais, id], destino, vistos));
    }
    return [id, ...no.descendentes];
  };
  const vistos = new Set<string>();
  for (const raiz of [...(filhos.get("") ?? [])].sort(alfa)) {
    visitar(raiz, 0, [], grupos[verticalDaRota(raiz["path"])], vistos);
  }
  return (["condominio", "geral"] as const)
    .map((vertical) => ({ vertical, titulo: TITULO_VERTICAL_PLANO[vertical], nos: grupos[vertical] }))
    .filter((g) => g.nos.length > 0);
}

/**
 * Marcar uma função marca também as telas acima dela (a aba só abre com o módulo) e as abaixo;
 * desmarcar remove a função e tudo o que está abaixo, mantendo o módulo e as outras abas.
 */
export function alternarFuncao(selecao: ReadonlySet<string>, no: NoFuncao, marcar: boolean): Set<string> {
  const nova = new Set(selecao);
  if (marcar) for (const id of [no.id, ...no.ancestrais, ...no.descendentes]) nova.add(id);
  else for (const id of [no.id, ...no.descendentes]) nova.delete(id);
  return nova;
}

/** Marca ou limpa todas as funções de um grupo, sem tocar nas dos outros. */
export function alternarGrupo(selecao: ReadonlySet<string>, grupo: GrupoFuncoes, marcar: boolean): Set<string> {
  const nova = new Set(selecao);
  for (const no of grupo.nos) if (marcar) nova.add(no.id); else nova.delete(no.id);
  return nova;
}

export function mesmaSelecao(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** Busca por nome ou rota; mantém os módulos acima do que foi encontrado para dar contexto. */
export function filtrarNos(nos: NoFuncao[], busca: string): NoFuncao[] {
  const termo = busca.trim().toLocaleLowerCase("pt-BR");
  if (!termo) return nos;
  const bate = nos.filter((n) => n.label.toLocaleLowerCase("pt-BR").includes(termo) || n.path.toLowerCase().includes(termo));
  const manter = new Set(bate.flatMap((n) => [n.id, ...n.ancestrais]));
  return nos.filter((n) => manter.has(n.id));
}

/** Mensagem para o usuário quando a leitura ou gravação das funções do plano falha. */
export function erroPlanoFuncoes(e: unknown): string {
  const erro = (e ?? {}) as { code?: string; message?: string };
  const msg = s(erro.message);
  if (erro.code === "PGRST202" || erro.code === "42883" || /could not find the function/i.test(msg)) {
    return `Para escolher as funções do plano, rode antes no SQL Editor o script ${SCRIPT_PLANOS} (está em Files).`;
  }
  if (erro.code === "42501") return msg || "Somente o perfil Master define as funções de um plano.";
  return msg || "Não foi possível carregar as funções do plano.";
}

/** Mensagem para falha ao ler ou gravar a exibição do serviço na página inicial. */
export function erroPlanoSite(e: unknown): string {
  const erro = (e ?? {}) as { code?: string; message?: string };
  const msg = s(erro.message);
  if (erro.code === "PGRST202" || erro.code === "42883" || /could not find the function/i.test(msg)) {
    return `Para escolher o que aparece no site, rode antes no SQL Editor o script ${SCRIPT_SITE} (está em Files).`;
  }
  return msg || "Não foi possível salvar a exibição no site.";
}
