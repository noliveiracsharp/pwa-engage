/** Tabelas filhas (ex.: itens e fotos do laudo) não têm `empresa_id`: herdam a empresa do registro pai.
 *  Nelas o filtro de empresa é impossível; a leitura segue pela mesma procedure, protegida pelo RLS. */
type ErroBanco = { code?: string | null; message?: string | null } | null | undefined;

/** O banco recusou o filtro porque a tabela não tem a coluna `empresa_id`? */
export function semColunaEmpresa(erro: ErroBanco): boolean {
  if (!erro) return false;
  const msg = String(erro.message ?? "");
  if (!/\bempresa_id\b/.test(msg)) return false;
  return String(erro.code ?? "") === "42703" || /does not exist|não existe/i.test(msg);
}

const semEmpresa = new Set<string>();
/** Lembra a tabela para não repetir, a cada leitura, um filtro que o banco já recusou. */
export const marcarSemEmpresa = (tabela: string) => { semEmpresa.add(tabela); };
export const tabelaSemEmpresa = (tabela: string) => semEmpresa.has(tabela);
