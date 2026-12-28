import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Copy, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CampoInfo } from "@/components/ui/campo-info";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { DiagnosticoConteudo, SeloDiagnostico } from "@/components/agentes/DiagnosticoConteudo";
import type { OsInicial } from "@/components/manutencoes/ManutencaoSheet";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { linkDiagnostico, mensagemLinkDiagnostico, ROTULO_STATUS_AGENTE, statusAgente } from "@/lib/agentes";
import { rpcAgente, useAtualizarAgentes, useDiagnosticos } from "@/lib/agentes-painel";
import { rowId, useTableRows } from "@/lib/crud";
import { origemPublica } from "@/lib/dominio-publico";
import type { Row } from "@/lib/row";

const quando = (v: string | null) => (v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

/**
 * Atendimento → enviar o diagnóstico do servidor ao cliente. O link nasce vinculado ao protocolo
 * e os resultados ficam listados aqui para a equipe acompanhar sem sair da conversa.
 */
export function EnviarDiagnosticoDialog({ open, onOpenChange, atendimentoId, condominioId, primeiroNome, temTelefone, enviar, onAbrirOs }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  atendimentoId: string;
  /** Cliente (condomínio) ligado ao contato, para sugerir o agente certo. */
  condominioId: string;
  primeiroNome: string;
  temTelefone: boolean;
  /** Envia o texto ao cliente pelo mesmo caminho das demais mensagens do atendimento. */
  enviar: (texto: string, ok: string) => Promise<void>;
  onAbrirOs: (inicial: OsInicial) => void;
}) {
  const { data: agentes = [], isLoading, error } = useTableRows("agente_dispositivos", open);
  const { data: parceiros = [] } = useTableRows("parceiros", open);
  const { data: diagnosticos = [] } = useDiagnosticos({ atendimento: atendimentoId }, open);
  const perms = usePagePermissions("/agentes");
  const atualizar = useAtualizarAgentes();
  const [agenteId, setAgenteId] = useState("");
  const [simulado, setSimulado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [vendo, setVendo] = useState("");

  const ativos = useMemo(() => agentes.filter((a) => a["ativo"] !== false), [agentes]);
  const nomeCondo = useMemo(() => new Map(parceiros.map((p) => [String(rowId(p)), String(p["nome_fantasia"] || p["nome"] || p["razao_social"] || "")])), [parceiros]);
  const agentePorId = useMemo(() => new Map(agentes.map((a) => [String(rowId(a)), a])), [agentes]);

  useEffect(() => {
    if (!open) { setVendo(""); setSimulado(false); setAgenteId(""); return; }
    if (agenteId || !ativos.length) return;
    // Sugere o agente do condomínio do contato; com um único agente, já vem escolhido.
    const doCliente = ativos.filter((a) => condominioId && String(a["condominio_id"]) === condominioId);
    const sugestao = doCliente.length === 1 ? doCliente[0] : ativos.length === 1 ? ativos[0] : undefined;
    if (sugestao) setAgenteId(String(rowId(sugestao)));
  }, [open, ativos, condominioId, agenteId]);

  const escolhido = agentePorId.get(agenteId);
  const situacao = escolhido
    ? statusAgente({ ativo: escolhido["ativo"] !== false, temToken: !!escolhido["token_prefix"], ultimoHeartbeat: (escolhido["ultimo_heartbeat"] as string | null) ?? null })
    : null;
  const vendoDiag = diagnosticos.find((d) => d.id === vendo);

  async function gerar(acao: "enviar" | "copiar") {
    if (!agenteId || ocupado) return;
    setOcupado(true);
    try {
      const { data, error: erro } = await rpcAgente("agente_diagnostico_criar", {
        p_dispositivo: agenteId, p_origem: "link_cliente", p_atendimento: atendimentoId, p_simulado: simulado, p_iniciar: false,
      });
      if (erro) { toast.error(erro.message); return; }
      const link = linkDiagnostico(origemPublica(), String((data as { token_publico?: string } | null)?.token_publico ?? ""));
      if (acao === "copiar") {
        await navigator.clipboard.writeText(link);
        toast.success("Link do diagnóstico copiado");
      } else {
        await enviar(mensagemLinkDiagnostico(primeiroNome, link, simulado), "Link do diagnóstico enviado ao cliente");
      }
      await atualizar();
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b p-4 pr-12">
          <DialogTitle>{vendoDiag ? "Resultado do diagnóstico" : "Diagnóstico do servidor"}</DialogTitle>
          <DialogDescription>
            {vendoDiag ? String(agentePorId.get(vendoDiag.dispositivo_id)?.["nome"] ?? "Agente") : "Envie ao cliente um link para verificar o servidor do condomínio. O resultado fica ligado a este atendimento."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {vendoDiag ? (
            <>
              <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setVendo("")}><ArrowLeft className="mr-1 h-4 w-4" /> Voltar</Button>
              <DiagnosticoConteudo diagnostico={vendoDiag} agente={agentePorId.get(vendoDiag.dispositivo_id)} podeReiniciar={perms.canUpdate} onAbrirOs={onAbrirOs} />
            </>
          ) : (
            <>
              {isLoading ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando agentes…</p>
              ) : error ? (
                <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">Não foi possível carregar os agentes. Confira se o script de Agentes foi executado no banco.</p>
              ) : ativos.length === 0 ? (
                <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">Nenhum agente cadastrado para esta empresa. Cadastre o servidor do condomínio na tela Agentes para enviar o diagnóstico.</p>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="diag-agente">Servidor do condomínio</Label>
                    <SearchSelect
                      id="diag-agente" value={agenteId} onChange={setAgenteId} allowClear={false} placeholder="Escolha o agente"
                      options={ativos.map((a) => ({ value: String(rowId(a)), label: String(a["nome"] ?? ""), hint: nomeCondo.get(String(a["condominio_id"])) }))}
                    />
                    {situacao && !simulado && situacao !== "online" && (
                      <p className="text-xs text-warning-foreground">Este agente está {ROTULO_STATUS_AGENTE[situacao].toLowerCase()}: o cliente só conseguirá iniciar quando o servidor voltar a se comunicar.</p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div className="flex min-w-0 items-center gap-1">
                      <Label htmlFor="diag-simulado" className="min-w-0">Modo simulação</Label>
                      <CampoInfo rotulo="Modo simulação">Usa dados de exemplo para testar o envio e a página do cliente antes de instalar o agente. Tudo aparece identificado como Simulação e nada é alterado no servidor.</CampoInfo>
                    </div>
                    <Switch id="diag-simulado" checked={simulado} onCheckedChange={setSimulado} />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Button variant="outline" disabled={!agenteId || ocupado} onClick={() => void gerar("copiar")}><Copy className="mr-2 h-4 w-4" /> Gerar e copiar link</Button>
                    <Button disabled={!agenteId || ocupado || !temTelefone} onClick={() => void gerar("enviar")}>
                      {ocupado ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />} Enviar ao cliente
                    </Button>
                  </div>
                  {!temTelefone && <p className="text-xs text-muted-foreground">Este contato não tem telefone: gere e copie o link para enviar por outro canal.</p>}
                </div>
              )}

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Diagnósticos deste atendimento</h3>
                {diagnosticos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum diagnóstico enviado neste atendimento.</p> : (
                  <ul className="divide-y rounded-lg border bg-card">
                    {diagnosticos.map((d) => (
                      <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3">
                        <div className="min-w-0 space-y-1">
                          <p className="truncate text-sm font-medium">{String(agentePorId.get(d.dispositivo_id)?.["nome"] ?? "Agente")}</p>
                          <div className="flex flex-wrap items-center gap-2"><SeloDiagnostico d={d} /><span className="text-xs text-muted-foreground">{quando(d.created_at)}</span></div>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => setVendo(d.id)}>Ver</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
