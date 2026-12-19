import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Inbox, MessageCircle, MessageSquareText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { useAudit } from "@/lib/audit";
import { etapasDoKanban, kanbanDoModuloOrcamentos } from "@/lib/orcamento-kanban";
import { SITUACOES } from "@/lib/orcamentos";
import { CaptacaoLeads } from "@/components/orcamentos/CaptacaoLeads";
import { ReguaOfertas } from "@/components/orcamentos/ReguaOfertas";
import { ConfigAprovacaoOferta } from "@/components/orcamentos/AprovacaoOfertas";
import { ConfigAprovacaoDialog } from "@/components/cotacoes/AprovacaoCompras";
import { ModelosMensagemButton } from "@/components/layout/ModelosMensagem";
import { AvisoMinhasOfertas, useEscopoRelatorios } from "@/components/relatorios/EscopoRelatorio";
import { AVISO_REGRAS_COMPRAS } from "@/lib/relatorios-escopo";

/** Aba de configuração: cartão com o conteúdo direto na página (ou o atalho da tela existente). Acesso pela função filha. */
function Painel({ path, icone, titulo, texto, largura = "max-w-2xl", children }: { path: string; icone: ReactNode; titulo: string; texto: string; largura?: string; children: (editar: boolean) => ReactNode }) {
  const p = usePagePermissions(path);
  if (p.loading) return null;
  if (!p.canRead) return <p className="text-muted-foreground text-sm">Você não tem acesso a esta aba.</p>;
  return (
    <div className={`${largura} rounded-lg border bg-card p-5`}>
      <div className="mb-1 flex items-center gap-2 font-semibold">{icone}{titulo}</div>
      <p className="mb-4 text-sm text-muted-foreground">{texto}</p>
      {children(p.canUpdate || p.canCreate)}
    </div>
  );
}

export function AbaCaptacaoLeads() {
  return (
    <Painel path="/orcamentos/captacao" largura="max-w-3xl" icone={<Inbox className="h-4 w-4" />} titulo="Captação de leads" texto='Cada lead enviado pelo site, formulário ou anúncio vira uma Oferta "Em andamento", com o cliente cadastrado, um vendedor sorteado (roleta) e uma ligação agendada para 1 hora depois.'>
      {(editar) => <CaptacaoLeads canEdit={editar} />}
    </Painel>
  );
}

export function AbaReguaOfertas() {
  const { data: etapas = [], isLoading } = useQuery({ queryKey: ["orcamentos-etapas-kanban"], queryFn: async () => etapasDoKanban(await kanbanDoModuloOrcamentos()) });
  const situacoes = etapas.length ? etapas.map((e) => e.descricao) : SITUACOES.map((s) => String(s.value));
  return (
    <Painel path="/orcamentos/regua" largura="max-w-5xl" icone={<MessageCircle className="h-4 w-4" />} titulo="Régua de acompanhamento" texto="Mensagens automáticas de acompanhamento das ofertas enviadas.">
      {(editar) => (isLoading ? null : <ReguaOfertas canEdit={editar} situacoes={situacoes} />)}
    </Painel>
  );
}

export function AbaWorkflowOfertas() {
  return (
    <Painel path="/orcamentos/workflow" icone={<ShieldCheck className="h-4 w-4" />} titulo="Workflow de aprovação" texto="Quem aprova as ofertas e em quais condições.">
      {(editar) => <ConfigAprovacaoOferta canEdit={editar} />}
    </Painel>
  );
}

export function AbaWorkflowCompras() {
  const [open, setOpen] = useState(false);
  // As regras de aprovação valem para a empresa inteira: além da permissão da aba, exigem perfil de gestão.
  const { gestor, carregando } = useEscopoRelatorios();
  const gestao = gestor && !carregando;
  return (
    <Painel path="/cotacoes/workflow" icone={<ShieldCheck className="h-4 w-4" />} titulo="Workflow de aprovação" texto="Quem aprova as compras e em quais condições.">
      {(editar) => (<div className="space-y-3">{editar && !carregando && !gestor && <AvisoMinhasOfertas texto={AVISO_REGRAS_COMPRAS} />}<Button disabled={!editar || !gestao} onClick={() => setOpen(true)}>Configurar aprovação</Button><ConfigAprovacaoDialog open={open && gestao} onOpenChange={setOpen} /></div>)}
    </Painel>
  );
}

export function AbaTextosWhatsapp() {
  const { empresaId } = useAudit();
  return (
    <Painel path="/cotacoes/textos-whatsapp" icone={<MessageSquareText className="h-4 w-4" />} titulo="Textos do WhatsApp" texto="Mensagens enviadas automaticamente aos fornecedores pelo WhatsApp.">
      {(editar) => (editar ? <ModelosMensagemButton empresaId={empresaId} /> : <p className="text-sm text-muted-foreground">Somente leitura.</p>)}
    </Painel>
  );
}
