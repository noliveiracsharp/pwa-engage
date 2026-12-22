import { pick, type Row } from "@/lib/row";

export type AbaChatInterno = "atendentes" | "grupos" | "tarefas";

export type ContagensAbasChat = {
  atendentes: number;
  grupos: number;
  tarefas: number;
  totalMensagens: number;
  total: number;
};

/** Soma não lidas separadas por aba, ignorando chaves órfãs (ex.: de outra empresa). */
export function contarNaoLidasAbas({
  naoLidas,
  usuarios,
  grupos,
  tarefasPendentes,
  condo,
}: {
  naoLidas: Record<string, number>;
  usuarios: Row[];
  grupos: Row[];
  tarefasPendentes: number;
  condo: boolean;
}): ContagensAbasChat {
  const idsUsuarios = new Set(usuarios.map((u) => String(u["id"] ?? "")).filter(Boolean));
  const idsGrupos = new Set(grupos.map((g) => String(g["id"] ?? "")).filter(Boolean));

  let atendentes = 0;
  let gruposTotal = 0;

  for (const [chave, qtd] of Object.entries(naoLidas)) {
    const valor = Number.isFinite(qtd) && qtd > 0 ? Math.floor(qtd) : 0;
    if (!valor) continue;
    if (idsGrupos.has(chave)) gruposTotal += valor;
    else if (idsUsuarios.has(chave)) atendentes += valor;
  }

  const tarefas = condo ? 0 : Math.max(0, Math.floor(tarefasPendentes || 0));
  const totalMensagens = atendentes + gruposTotal;

  return {
    atendentes,
    grupos: gruposTotal,
    tarefas,
    totalMensagens,
    total: totalMensagens + tarefas,
  };
}

/** Escolhe qual aba focar ao abrir o painel para que o usuário veja logo de onde vem o badge. */
export function escolherAbaInicial({
  atendentes,
  grupos,
  tarefas,
  condo,
  atual,
}: {
  atendentes: number;
  grupos: number;
  tarefas: number;
  condo: boolean;
  atual: AbaChatInterno;
}): AbaChatInterno {
  if (atendentes > 0) return "atendentes";
  if (grupos > 0) return "grupos";
  if (!condo && tarefas > 0) return "tarefas";
  if (condo && atual === "tarefas") return "atendentes";
  return atual;
}

/** Ordena atendentes: não lidos primeiro, depois online, depois ordem alfabética. */
export function ordenarAtendentesChat(usuarios: Row[], online: Set<string>, naoLidas: Record<string, number>): Row[] {
  return [...usuarios].sort((a, b) => {
    const idA = String(a["id"] ?? "");
    const idB = String(b["id"] ?? "");
    const nDiff = (naoLidas[idB] ?? 0) - (naoLidas[idA] ?? 0);
    if (nDiff !== 0) return nDiff;
    const onDiff = Number(online.has(idB)) - Number(online.has(idA));
    if (onDiff !== 0) return onDiff;
    return String(pick(a, ["nome"], "")).localeCompare(String(pick(b, ["nome"], "")), "pt-BR", { sensitivity: "base" });
  });
}

/** Ordena grupos: não lidos primeiro, depois ordem alfabética. */
export function ordenarGruposChat(grupos: Row[], naoLidas: Record<string, number>): Row[] {
  return [...grupos].sort((a, b) => {
    const idA = String(a["id"] ?? "");
    const idB = String(b["id"] ?? "");
    const nDiff = (naoLidas[idB] ?? 0) - (naoLidas[idA] ?? 0);
    if (nDiff !== 0) return nDiff;
    return String(a["nome"] ?? "").localeCompare(String(b["nome"] ?? ""), "pt-BR", { sensitivity: "base" });
  });
}

/** Formata contador compacto para badges. */
export function formatarBadgeChat(n: number, limite = 99): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  const inteiro = Math.floor(n);
  return inteiro > limite ? `${limite}+` : String(inteiro);
}