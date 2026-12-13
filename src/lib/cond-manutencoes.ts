/** Regras puras de Manutenções & Patrimônio do condomínio (reaproveita o motor de src/lib/manutencoes.ts). */

export const STATUS_PATRIMONIO = [
  { value: "ativo", label: "Ativo", cls: "bg-success/15 text-success" },
  { value: "em_manutencao", label: "Em manutenção", cls: "bg-warning/15 text-warning" },
  { value: "inativo", label: "Inativo", cls: "bg-muted text-muted-foreground" },
  { value: "baixado", label: "Baixado", cls: "bg-destructive/15 text-destructive" },
];

export type SituacaoPlano = "no_prazo" | "proximo" | "vencido";
export const SITUACAO_PLANO: Record<SituacaoPlano, { label: string; cls: string }> = {
  no_prazo: { label: "No prazo", cls: "bg-success/15 text-success" },
  proximo: { label: "Vence em breve", cls: "bg-warning/15 text-warning" },
  vencido: { label: "Vencido", cls: "bg-destructive/15 text-destructive" },
};

/** Vencido = data passou; próximo = vence em até 15 dias; senão no prazo. */
export function situacaoPlano(proximaData: string, hojeIso: string, janelaDias = 15): SituacaoPlano {
  const d = proximaData.slice(0, 10), h = hojeIso.slice(0, 10);
  if (d < h) return "vencido";
  const lim = new Date(`${h}T00:00:00Z`);
  lim.setUTCDate(lim.getUTCDate() + janelaDias);
  return d <= lim.toISOString().slice(0, 10) ? "proximo" : "no_prazo";
}

/** Cargos avisados quando uma manutenção é concluída ou tem não conformidade. */
export const CARGOS_AVISADOS = ["sindico_morador", "sindico_profissional", "subsindico", "gerente"];

type Membro = { nome?: unknown; cargo?: unknown; celular?: unknown; fim?: unknown };
/** Responsáveis com celular e mandato vigente, sem telefones repetidos. */
export function destinatariosAviso(equipe: Membro[], hojeIso: string) {
  const vistos = new Set<string>();
  const out: { nome: string; celular: string }[] = [];
  for (const m of equipe) {
    const cel = String(m.celular ?? "").replace(/\D/g, "");
    const fim = String(m.fim ?? "").slice(0, 10);
    if (!CARGOS_AVISADOS.includes(String(m.cargo ?? "")) || cel.length < 10 || (fim && fim < hojeIso.slice(0, 10)) || vistos.has(cel)) continue;
    vistos.add(cel);
    out.push({ nome: String(m.nome ?? ""), celular: cel });
  }
  return out;
}

/** Texto do aviso aos responsáveis. */
export function mensagemResponsaveis(d: { condominio: string; numero: string; tipo: string; titulo: string; quando: string; total: number; naoConformes: number; link: string; atraso?: string }) {
  return [
    `🔧 *${d.condominio}*`,
    `Manutenção ${d.tipo} *${d.numero}* concluída: ${d.titulo}`,
    `Concluída em ${d.quando}.`,
    d.atraso?.trim() ? `⚠️ Realizada em atraso: ${d.atraso.trim()}` : "",
    d.total ? (d.naoConformes ? `⚠️ ${d.naoConformes} de ${d.total} itens NÃO conformes — requer providência.` : `✅ Todos os ${d.total} itens conformes.`) : "",
    `Relatório com fotos: ${d.link}`,
  ].filter(Boolean).join("\n");
}

export type DestinoManutencao = { nome: string; canal: "whatsapp" | "email"; destino: string };
/** All active syndics, deputies and managers; deduplicate per channel, not per record. */
export function canaisAviso(equipe: (Membro & { email?: unknown; status?: unknown; inicio?: unknown })[], hojeIso: string): DestinoManutencao[] {
  const out: DestinoManutencao[] = [], vistos = new Set<string>();
  for (const m of equipe) {
    if (m.status === false || !CARGOS_AVISADOS.includes(String(m.cargo ?? "")) || (m.inicio && String(m.inicio).slice(0,10) > hojeIso) || (m.fim && String(m.fim).slice(0,10) < hojeIso)) continue;
    let cel = String(m.celular ?? "").replace(/\D/g, "");
    if (cel.length === 10 || cel.length === 11) cel = `55${cel}`;
    const email = String(m.email ?? "").trim().toLowerCase();
    const canais: { canal: "whatsapp" | "email"; destino: string }[] = [];
    if (cel.length >= 12 && cel.length <= 15) canais.push({ canal: "whatsapp", destino: cel });
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) canais.push({ canal: "email", destino: email });
    for (const c of canais) if (!vistos.has(`${c.canal}:${c.destino}`)) { vistos.add(`${c.canal}:${c.destino}`); out.push({ nome: String(m.nome ?? ""), ...c }); }
  }
  return out;
}
/** A delivery failure never undoes completion and never stops another channel. No automatic retries. */
export async function processarAvisosManutencao(destinos: DestinoManutencao[], enviar: (d: DestinoManutencao) => Promise<string | null>) {
  const resultado = { whatsapp: 0, email: 0, falhas: 0, detalhes: [] as { nome: string; canal: "whatsapp" | "email"; motivo: string }[] };
  for (const d of destinos) {
    let erro: unknown;
    try { erro = await enviar(d); if (!erro) resultado[d.canal]++; }
    catch (e) { erro = e; }
    if (erro) {
      resultado.falhas++;
      resultado.detalhes.push({ nome: d.nome, canal: d.canal, motivo: motivoAvisoManutencao(erro, d.canal) });
    }
  }
  return resultado;
}

/** Whitelisted diagnosis: provider responses may contain credentials or private payloads. */
export function motivoAvisoManutencao(erro: unknown, canal: "whatsapp" | "email") {
  const texto = erro instanceof Error ? erro.message : String(erro ?? "");
  if (texto.startsWith("Nenhum WhatsApp disponível")) return "Nenhum WhatsApp disponível no condomínio ou na administradora vinculada. Confira as conexões da empresa.";
  if (/Não foi possível consultar (o WhatsApp autorizado|a administradora vinculada|a empresa gestora)/.test(texto)) return "Não foi possível consultar as conexões ou a gestora vinculada. Confira seu acesso às empresas.";
  if (/SMTP|e-mail.*configur|email.*configur/i.test(texto)) return "Confira a configuração de e-mail da empresa responsável pelo envio.";
  if (/401|403|permiss|Unauthorized|Forbidden/i.test(texto)) return "Envio recusado por falta de autorização. Confira o acesso e a conexão do canal.";
  if (/404|ação.*(inválida|desconhecida)|acao.*(invalida|desconhecida)|PGRST202/i.test(texto)) return "Serviço de envio indisponível ou desatualizado. Confira a função de envio instalada.";
  if (/token|Instance ID/i.test(texto)) return "Confira as credenciais da conexão de WhatsApp da empresa.";
  if (/telefone|e-mail inválido/i.test(texto)) return "Confira o contato do responsável cadastrado na diretoria.";
  if (/Failed to fetch|network|timeout|fetch failed/i.test(texto)) return "A comunicação com o serviço falhou. O envio não foi confirmado; não houve nova tentativa automática.";
  return `${canal === "whatsapp" ? "WhatsApp" : "E-mail"} não confirmado pelo serviço. Confira os registros do canal antes de reenviar.`;
}

/** OS em aberto cuja data prevista (dia, fuso de Brasília) já passou. */
export function osAtrasada(dataPrevista: string, status: string, hojeIso: string) {
  if (!dataPrevista || status === "concluida" || status === "cancelada") return false;
  const d = new Date(dataPrevista);
  if (!Number.isFinite(d.getTime())) return false;
  return d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) < hojeIso.slice(0, 10);
}

/** Observações com a justificativa de atraso registrada no fim (sem novas colunas). */
export function observacoesComAtraso(obs: string, justificativa: string, quando: string) {
  const j = justificativa.trim();
  if (!j) return obs;
  return [obs.trim(), `[Atraso justificado em ${quando}]: ${j}`].filter(Boolean).join("\n\n");
}
