import { tabelaLeitura } from "./procedures-lista";
import { instanciaParaAvisos } from "./instancia-finalidade";
import type { Row } from "./row";

const COLUNAS_GESTORA = ["administradora_id", "parceiro_pai_id", "empresa_id", "empresa_pai_id"] as const;

/** Gestoras persistidas do condomínio, na ordem: administradora, matriz/empresa pai, empresa dona. */
export function gestorasDoCondominio(condominioId: string, ...registros: (Row | null | undefined)[]): string[] {
  const ids: string[] = [];
  for (const col of COLUNAS_GESTORA) for (const r of registros) {
    const id = String(r?.[col] ?? "");
    if (id && id !== condominioId && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Only the condominium's current, persisted owners may supply a fallback instance. */
export async function instanciaAvisoCondominio(condominioId: string): Promise<Row | undefined> {
  const ler = async (empresaId: string) => {
    const { data, error } = await tabelaLeitura("empresas_instancias").eq("empresa_id", empresaId as never);
    if (error) throw new Error("Não foi possível consultar o WhatsApp autorizado. Confira seu acesso à empresa.");
    return instanciaParaAvisos((data ?? []) as Row[]);
  };
  const propria = await ler(condominioId);
  if (propria) return propria;
  const { data: parceiro, error } = await tabelaLeitura("parceiros").select("id,administradora_id,parceiro_pai_id,empresa_id").eq("id", condominioId as never).maybeSingle();
  if (error) throw new Error("Não foi possível consultar a administradora vinculada ao condomínio.");
  let gestoras = gestorasDoCondominio(condominioId, parceiro as Row | null);
  for (const id of gestoras) { const inst = await ler(id); if (inst) return inst; }
  const { data: empresa, error: erroEmpresa } = await tabelaLeitura("empresas").select("id,administradora_id,empresa_pai_id").eq("id", condominioId as never).maybeSingle();
  if (erroEmpresa) throw new Error("Não foi possível consultar a empresa gestora do condomínio.");
  const vistos = new Set(gestoras);
  gestoras = gestorasDoCondominio(condominioId, empresa as Row | null).filter((id) => !vistos.has(id));
  for (const id of gestoras) { const inst = await ler(id); if (inst) return inst; }
  return undefined;
}

type Midia = { url: string; tipo: "imagem" | "video" | "documento"; nome?: string };

/**
 * Resolve once per completion; never change instance after an attempted dispatch.
 * reservaEmpresaId: company used only when the condominium chain has no connection at all
 * (decided before any dispatch), so existing notices keep their sender.
 */
export function criarEnvioWhatsappCondominio(condominioId: string, reservaEmpresaId?: string) {
  let instancia: Promise<Row | undefined> | undefined;
  return async (telefone: string, texto: string, midia?: Midia): Promise<string | null> => {
    instancia ??= reservaEmpresaId ? instanciaAvisoCondominio(condominioId).catch(() => undefined) : instanciaAvisoCondominio(condominioId);
    const inst = await instancia;
    if (!inst) {
      if (reservaEmpresaId) {
        const { enviarWhatsappEmpresa } = await import("./manutencoes");
        return enviarWhatsappEmpresa(reservaEmpresaId, telefone, texto, midia);
      }
      return "Nenhum WhatsApp disponível no condomínio, na administradora ou na empresa pai. Confira as conexões da empresa.";
    }
    const { dispararMensagem } = await import("./atendimentos-envio");
    await dispararMensagem({ instancia: inst, mensagemId: null, atendimentoId: null, telefone, texto, ...(midia ? { midiaUrl: midia.url, tipo: midia.tipo, nomeArquivo: midia.nome } : {}) });
    return null;
  };
}
