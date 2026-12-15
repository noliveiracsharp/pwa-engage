/** Regras puras de vertical (Corporativo x Condomínios) para perfis e funções. */
export type Vertical = "global" | "geral" | "condominio";
type Row = Record<string, unknown>;

const NOMES_CONDO = /^(s[ií]ndico|subs[ií]ndico|conselho|conselheiro|portaria|porteiro|morador)$/i;
const ROTAS_CONDO = ["/condominios", "/minha-unidade"];

export const ROTULO_VERTICAL: Record<Vertical, string> = {
  global: "Global",
  geral: "Corporativo",
  condominio: "Condomínios",
};

/** Vertical do perfil: coluna `vertical` quando existe; senão deduz pelo nome/ordem. */
export function verticalDoPerfil(p: Row): Vertical {
  const v = String(p["vertical"] ?? "");
  if (v === "global" || v === "geral" || v === "condominio") return v;
  if (Number(p["ordem"]) === 0) return "global";
  return NOMES_CONDO.test(String(p["descricao"] ?? "").trim()) ? "condominio" : "geral";
}

/** Vertical da função pela rota (dela ou da raiz): /condominios/* é Condomínios. */
export function verticalDaRota(path: unknown): Exclude<Vertical, "global"> {
  const p = String(path ?? "");
  return ROTAS_CONDO.some((r) => p === r || p.startsWith(r + "/")) ? "condominio" : "geral";
}

type VerticalPerfil = Exclude<Vertical, "global">;

/** Modelo do sistema: perfil sem empresa (fora o Master), que cada empresa ou condomínio usa como cópia. */
export function ehModeloPerfil(p: Row): boolean {
  return !p["empresa_id"] && verticalDoPerfil(p) !== "global";
}

const daEmpresa = (p: Row, empresaId: unknown) =>
  Boolean(p["empresa_id"]) && empresaId != null && String(p["empresa_id"]) === String(empresaId);
const nomePerfil = (p: Row) => String(p["descricao"] ?? "").trim().toLocaleLowerCase("pt-BR");

/** A empresa/condomínio ainda não tem perfis próprios (da vertical pedida, ou de nenhuma): cadastro novo ou antes de importar. */
export function empresaSemPerfis(perfis: Row[], empresaId: unknown, vertical?: VerticalPerfil): boolean {
  return empresaId == null || !perfis.some((p) => daEmpresa(p, empresaId) && (!vertical || verticalDoPerfil(p) === vertical));
}

/** Modelos ativos que a empresa/condomínio ainda não tem (pelo nome), em ordem de nível. */
export function modelosAImportar<T extends Row>(perfis: T[], empresaId: unknown, vertical?: VerticalPerfil): T[] {
  if (empresaId == null) return [];
  const nomes = new Set(perfis.filter((p) => daEmpresa(p, empresaId)).map(nomePerfil));
  return perfis
    .filter((p) => ehModeloPerfil(p) && p["status"] !== false && !nomes.has(nomePerfil(p)))
    .filter((p) => !vertical || verticalDoPerfil(p) === vertical)
    .sort((a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0));
}

/** Quem altera o perfil: Master sempre; a empresa, só os dela (ou os modelos enquanto não tem os seus). */
export function podeAlterarPerfil(p: Row, perfis: Row[], empresaId: unknown, isMaster: boolean): boolean {
  if (isMaster) return true;
  if (verticalDoPerfil(p) === "global") return false;
  return daEmpresa(p, empresaId) || (ehModeloPerfil(p) && empresaSemPerfis(perfis, empresaId));
}

/**
 * Perfis que a empresa/condomínio usa: os próprios; Master fica de fora.
 * Os modelos só entram enquanto não há perfis próprios ou quando `modelos` é pedido (Master);
 * `vertical` limita os modelos a uma vertical e compara só com os próprios dela (os próprios aparecem sempre).
 */
export function perfisDaEmpresa<T extends Row>(
  perfis: T[], empresaId: unknown, opcoes: { modelos?: boolean; vertical?: VerticalPerfil } = {},
): T[] {
  return perfis.filter((p) => {
    const v = verticalDoPerfil(p);
    if (v === "global") return false;
    if (p["empresa_id"]) return empresaId == null || daEmpresa(p, empresaId);
    if (opcoes.modelos === true) return true;
    return (!opcoes.vertical || v === opcoes.vertical) && empresaSemPerfis(perfis, empresaId, opcoes.vertical);
  });
}
