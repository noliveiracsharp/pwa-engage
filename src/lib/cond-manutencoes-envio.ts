import { tabelaLeitura } from "./procedures-lista";
import { instanciaParaAvisos } from "./instancia-finalidade";
import type { Row } from "./row";

/** Only the condominium's current, authorized owner may supply a fallback instance. */
export async function instanciaAvisoCondominio(condominioId: string): Promise<Row | undefined> {
  const ler = async (empresaId: string) => {
    const { data, error } = await tabelaLeitura("empresas_instancias").eq("empresa_id", empresaId as never);
    if (error) throw new Error("Não foi possível consultar o WhatsApp autorizado. Confira seu acesso à empresa.");
    return instanciaParaAvisos((data ?? []) as Row[]);
  };
  const propria = await ler(condominioId);
  if (propria) return propria;
  const { data: parceiro, error } = await tabelaLeitura("parceiros").select("id,administradora_id,empresa_id").eq("id", condominioId as never).maybeSingle();
  if (error) throw new Error("Não foi possível consultar a administradora vinculada ao condomínio.");
  let gestora = String(parceiro?.["administradora_id"] || parceiro?.["empresa_id"] || "");
  if (!gestora || gestora === condominioId) {
    const { data: empresa, error: erroEmpresa } = await tabelaLeitura("empresas").select("id,empresa_pai_id").eq("id", condominioId as never).maybeSingle();
    if (erroEmpresa) throw new Error("Não foi possível consultar a empresa gestora do condomínio.");
    gestora = String(empresa?.["empresa_pai_id"] || "");
  }
  return gestora && gestora !== condominioId ? ler(gestora) : undefined;
}

/** Resolve once per completion; never change instance after an attempted dispatch. */
export function criarEnvioWhatsappCondominio(condominioId: string) {
  let instancia: Promise<Row | undefined> | undefined;
  return async (telefone: string, texto: string): Promise<string | null> => {
    instancia ??= instanciaAvisoCondominio(condominioId);
    const inst = await instancia;
    if (!inst) return "Nenhum WhatsApp disponível no condomínio ou na administradora vinculada. Confira as conexões da empresa.";
    const { dispararMensagem } = await import("./atendimentos-envio");
    await dispararMensagem({ instancia: inst, mensagemId: null, atendimentoId: null, telefone, texto });
    return null;
  };
}