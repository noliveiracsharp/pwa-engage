import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, FileX2, Link2, Loader2, Plus, Save } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { InputMoeda } from "@/components/ui/input-moeda";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { CampoData } from "@/components/condominios/CampoData";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { DiagnosticoForm, ResumoCustos } from "@/components/rescisao/DiagnosticoForm";
import { ContratacoesCliente, chaveContrato } from "./ContratacoesCliente";
import { ContratoDetalhe } from "./ContratoDetalhe";
import { ContratoLegadoForm } from "./ContratoLegadoForm";
import { SCRIPT_CENTRAL, type CentralContratos } from "@/lib/contratos-central";
import { useAudit } from "@/lib/audit";
import { formatBRL, formatDate } from "@/lib/orcamentos";
import {
  AREAS_FALHA, CANAIS, MOTIVOS, PILARES, STATUS_RESCISAO, calcularRescisao, diagnosticoVazio, faltasDiagnostico,
  linkRescisao, payloadDiagnostico, type CalculoRescisao, type Contrato, type Contratacao, type TituloRec,
} from "@/lib/rescisao";
import type { Row } from "@/lib/row";

type Painel = { contrato: Contratacao; contratacoes: Contratacao[]; titulos: TituloRec[]; rescisoes: Row[] };
const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(fn, args);
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const faltaScript = (m: string) => /fn_contrato|fn_rescisao|does not exist|schema cache/i.test(m);
const ERRO_SCRIPT = "Rode o script conectcon-rescisao-contratacoes.sql no banco para atualizar a rescisão por contrato.";
const AVISOS = [{ value: "30", label: "30 dias" }, { value: "60", label: "60 dias" }, { value: "90", label: "90 dias" }];

/** Aba "Contrato e Rescisão" do cliente: dados do contrato, link do síndico, registro interno e efetivação no financeiro. */
export function RescisaoPainel({ clienteId, cliente, readOnly }: { clienteId: string; cliente: Row; readOnly?: boolean }) {
  const qc = useQueryClient();
  const { empresaId } = useAudit();
  const key = ["rescisao_painel", clienteId, empresaId];
  const nome = String(cliente["nome_fantasia"] || cliente["razao_social"] || cliente["nome"] || "Cliente");
  const { data, error, isLoading } = useQuery({
    queryKey: key,
    enabled: !!clienteId,
    queryFn: async () => {
      const { data, error } = await rpc("fn_contrato_cliente_ver", { p_cliente_id: clienteId, p_empresa_id: empresaId ?? null });
      if (error) throw new Error(error.message);
      return (data ?? { contrato: {}, titulos: [], rescisoes: [] }) as Painel;
    },
  });
  // Itens, PDF e catálogo: leitura à parte, para a aba continuar abrindo em bases sem o script da central.
  const keyCentral = ["contratos_central", clienteId, empresaId];
  const centralQ = useQuery({
    queryKey: keyCentral,
    enabled: !!clienteId,
    retry: false,
    queryFn: async () => {
      const { data, error } = await rpc("fn_contratos_central", { p_cliente_id: clienteId, p_empresa_id: empresaId ?? null });
      if (error) throw new Error(error.message);
      return data as CentralContratos;
    },
  });
  const central = centralQ.data ?? null;
  const recarregar = () => { void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: keyCentral }); };
  const [registrar, setRegistrar] = useState(false);
  const [selecionado, setSelecionado] = useState("");
  const [novoLegado, setNovoLegado] = useState(false);
  const contratacoes = data?.contratacoes ?? [];
  const elegiveis = contratacoes.filter((c) => c.apto && !c.rescindido);
  // Linha em evidência: a escolhida; sem escolha, o único contrato recorrente ativo ou a primeira contratação.
  const atual = contratacoes.find((c) => chaveContrato(c) === selecionado) ?? (elegiveis.length === 1 ? elegiveis[0] : contratacoes[0]);
  const keyAtual = atual ? chaveContrato(atual) : "";
  // A rescisão só vale para contrato recorrente ativo.
  const contrato = atual && atual.apto && !atual.rescindido ? atual : undefined;
  const keyContrato = contrato ? chaveContrato(contrato) : "";
  const temLegado = contratacoes.some((c) => !c.oferta_id);

  const link = useMutation({
    mutationFn: async () => {
      const { data, error } = await rpc("fn_rescisao_link_contrato", { p_cliente_id: clienteId, p_oferta_id: contrato?.oferta_id ?? null, p_empresa_id: empresaId ?? null });
      if (error) throw new Error(error.message);
      return String(data);
    },
    onSuccess: async (token) => {
      const url = linkRescisao(token);
      try { await navigator.clipboard.writeText(url); toast.success("Link copiado. Envie ao síndico por WhatsApp ou e-mail."); }
      catch { toast.info(url, { duration: 15000 }); }
      void recarregar();
    },
    onError: (e: Error) => toast.error(faltaScript(e.message) ? ERRO_SCRIPT : e.message),
  });

  if (isLoading) return <div className="grid place-items-center py-10"><Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando" /></div>;
  if (error) return <p className="py-6 text-sm text-destructive">{faltaScript((error as Error).message) ? ERRO_SCRIPT : "Não foi possível carregar o contrato."}</p>;
  const p = data!;
  if (!Array.isArray(p.contratacoes)) return <p className="py-6 text-sm text-destructive">{ERRO_SCRIPT}</p>;

  return (
    <div className="space-y-6">
      <ContratacoesCliente contratacoes={contratacoes} selecionado={novoLegado ? "" : keyAtual} selecionar={(k) => { setNovoLegado(false); setSelecionado(k); }} permitirEmAnalise detalhar central={central} />
      {centralQ.isError && <p role="status" className="rounded-lg border border-warning bg-warning/15 p-3 text-sm text-warning-foreground dark:text-warning">Para ver os serviços de cada contrato, anexar o PDF e cadastrar os serviços dos contratos anteriores, rode o script {SCRIPT_CENTRAL} no banco.</p>}
      {/* Sem a central instalada, o cadastro antigo grava por cima das condições de um contrato de Oferta: só aparece sem contrato recorrente. */}
      {!temLegado && !novoLegado && !readOnly && (central || !contratacoes.some((c) => c.apto)) && (
        <Button type="button" variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => setNovoLegado(true)}>
          <Plus className="mr-2 h-4 w-4" aria-hidden /> Cadastrar contrato anterior ao sistema
        </Button>
      )}
      {novoLegado && (central
        ? <ContratoLegadoForm contrato={null} central={central} clienteId={clienteId} readOnly={readOnly} onCancelar={() => setNovoLegado(false)} onSalvo={() => { setNovoLegado(false); setSelecionado("legado"); recarregar(); }} />
        : <section className="space-y-3 rounded-lg border border-border p-3">
            <p className="text-xs text-muted-foreground">Use somente para contrato mensal sem Oferta de origem. Não cadastre vendas de produtos ou serviços pontuais aqui.</p>
            <ContratoForm contrato={{ aviso_dias: 30, mensalidade: 0 }} clienteId={clienteId} empresaId={empresaId} readOnly={readOnly} onSalvo={() => { setNovoLegado(false); setSelecionado("legado"); recarregar(); }} />
            <div className="flex justify-end"><Button type="button" variant="outline" size="sm" onClick={() => setNovoLegado(false)}>Cancelar</Button></div>
          </section>)}
      {!novoLegado && atual && central && <ContratoDetalhe key={`d-${keyAtual}`} contrato={atual} central={central} clienteId={clienteId} readOnly={readOnly} onMudou={recarregar} />}
      {!novoLegado && contrato && (!contrato.oferta_id && central
        ? <ContratoLegadoForm key="legado" contrato={contrato} central={central} clienteId={clienteId} readOnly={readOnly} onSalvo={recarregar} />
        : <ContratoForm key={keyContrato} contrato={contrato} clienteId={clienteId} empresaId={empresaId} readOnly={readOnly} onSalvo={recarregar} />)}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Rescisão</h3>
        <div className="grid gap-2 sm:flex">
          <Button variant="outline" disabled={readOnly || !contrato || contrato.em_analise || link.isPending} onClick={() => link.mutate()}>
            {link.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />} Link do síndico
          </Button>
          <Button variant="outline" disabled={readOnly || !contrato || contrato.em_analise} onClick={() => setRegistrar(true)}>
            <FileX2 className="mr-2 h-4 w-4" /> Registrar rescisão recebida
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">O link abre as condições do contrato e o botão de rescisão para o síndico responder o Diagnóstico. Use "Registrar" quando o pedido chegar por e-mail, carta ou outro canal formal.</p>
        {p.rescisoes.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma rescisão registrada.</p> : (
          <div className="space-y-3">
            {p.rescisoes.map((r) => <RescisaoCard key={String(r["id"])} r={r} painel={p} contratoSelecionado={contrato} empresaId={empresaId} readOnly={readOnly} onMudou={recarregar} />)}
          </div>
        )}
      </section>
      {registrar && contrato && <RegistrarDialog open onOpenChange={setRegistrar} nome={nome} clienteId={clienteId} empresaId={empresaId} contrato={contrato} titulos={p.titulos} onSalvo={recarregar} />}
    </div>
  );
}

function ContratoForm({ contrato, clienteId, empresaId, readOnly, onSalvo }: { contrato: Painel["contrato"]; clienteId: string; empresaId: unknown; readOnly?: boolean | undefined; onSalvo: () => void }) {
  const ini = () => ({
    numero: String(contrato.numero ?? ""), inicio: String(contrato.inicio ?? "").slice(0, 10),
    vigencia_meses: contrato.vigencia_meses ? String(contrato.vigencia_meses) : "", taxa_ativacao: String(contrato.taxa_ativacao ?? 0),
    aviso_dias: String(contrato.aviso_dias ?? 30), mensalidade: String(contrato.mensalidade ?? 0),
  });
  const [f, setF] = useState(ini);
  useEffect(() => setF(ini()), [contrato]); // eslint-disable-line react-hooks/exhaustive-deps
  const salvar = useMutation({
    mutationFn: async () => {
      const { error } = await rpc("fn_contrato_cliente_salvar", { p_cliente_id: clienteId, p_dados: { ...f, oferta_id: contrato.oferta_id ?? null, prazo_indeterminado: contrato.prazo_indeterminado ?? false }, p_empresa_id: empresaId ?? null });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast.success("Contrato salvo."); onSalvo(); },
    onError: (e: Error) => toast.error(faltaScript(e.message) ? ERRO_SCRIPT : e.message),
  });
  const up = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Contrato</h3>
        {!contrato.salvo && contrato.sugerido_oferta && <Badge variant="secondary">Sugerido pela Oferta</Badge>}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="ct-num">Número do contrato</Label><Input id="ct-num" value={f.numero} disabled={readOnly} onChange={(e) => up("numero", e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="ct-ini">Início do contrato</Label><CampoData id="ct-ini" value={f.inicio} disabled={!!readOnly} inicio={2010} onChange={(v) => up("inicio", v)} /></div>
        <div className="space-y-1.5"><Label htmlFor="ct-vig">Vigência (meses)</Label><Input id="ct-vig" inputMode="numeric" placeholder="Vazio = indeterminado" value={f.vigencia_meses} disabled={readOnly} onChange={(e) => up("vigencia_meses", e.target.value.replace(/\D/g, ""))} /></div>
        <div className="space-y-1.5"><Label htmlFor="ct-taxa">Taxa de ativação</Label><InputMoeda id="ct-taxa" value={f.taxa_ativacao} disabled={readOnly} onChange={(v) => up("taxa_ativacao", v)} /></div>
        <div className="space-y-1.5"><Label htmlFor="ct-men">Mensalidade atual</Label><InputMoeda id="ct-men" value={f.mensalidade} disabled={readOnly} onChange={(v) => up("mensalidade", v)} /></div>
        <div className="space-y-1.5"><Label htmlFor="ct-aviso">Aviso prévio</Label><SearchSelect id="ct-aviso" value={f.aviso_dias} options={AVISOS} allowClear={false} disabled={readOnly} onChange={(v) => up("aviso_dias", v || "30")} /></div>
      </div>
      <div className="flex justify-end">
        <Button size="sm" disabled={readOnly || salvar.isPending} onClick={() => salvar.mutate()}>
          {salvar.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Salvar contrato
        </Button>
      </div>
    </section>
  );
}

function RegistrarDialog({ open, onOpenChange, nome, clienteId, empresaId, contrato, titulos, onSalvo }: {
  open: boolean; onOpenChange: (v: boolean) => void; nome: string; clienteId: string; empresaId: unknown; contrato: Contrato; titulos: TituloRec[]; onSalvo: () => void;
}) {
  const [canal, setCanal] = useState("email");
  const [data, setData] = useState(hoje());
  const [obs, setObs] = useState("");
  const [d, setD] = useState(diagnosticoVazio());
  const [faltas, setFaltas] = useState<string[]>([]);
  const calculo = useMemo(() => calcularRescisao(contrato, data || hoje(), titulos), [contrato, data, titulos]);
  const salvar = useMutation({
    mutationFn: async () => {
      const { error } = await rpc("fn_rescisao_registrar", {
        p_cliente_id: clienteId, p_empresa_id: empresaId ?? null,
        p_dados: { ...payloadDiagnostico(d), oferta_id: contrato.oferta_id ?? null, canal, data_solicitacao: data, observacao: obs },
        p_calculo: { ...calculo, cancelar: undefined },
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast.success("Rescisão registrada."); onSalvo(); onOpenChange(false); },
    onError: (e: Error) => toast.error(faltaScript(e.message) ? ERRO_SCRIPT : e.message),
  });
  const enviar = () => { const f = faltasDiagnostico(d); setFaltas(f); if (!f.length) salvar.mutate(); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>Registrar rescisão — {nome}</DialogTitle>
          <DialogDescription>Pedido formal recebido por e-mail, carta ou outro canal. As respostas seguem o Diagnóstico de Encerramento.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="rg-canal">Canal de origem</Label><SearchSelect id="rg-canal" value={canal} allowClear={false} options={CANAIS.filter((c) => c.value !== "link_sindico")} onChange={(v) => setCanal(v || "email")} /></div>
            <div className="space-y-1.5"><Label htmlFor="rg-data">Data da solicitação formal</Label><CampoData id="rg-data" value={data} inicio={2015} onChange={setData} /></div>
          </div>
          <ResumoCustos c={calculo} />
          <DiagnosticoForm d={d} set={setD} condominio={nome} disabled={salvar.isPending} />
          <div className="space-y-1.5"><Label htmlFor="rg-obs">Observação interna</Label><Textarea id="rg-obs" rows={3} value={obs} onChange={(e) => setObs(e.target.value)} /></div>
          <Label htmlFor="rg-aceite" className="flex cursor-pointer items-start gap-2 font-normal">
            <Checkbox id="rg-aceite" className="mt-0.5" checked={d.aceite_custos} onCheckedChange={(v) => setD({ ...d, aceite_custos: v === true })} />
            O cliente foi informado das condições contratuais, custos e aviso prévio.
          </Label>
          {faltas.length > 0 && <p role="alert" className="text-sm text-destructive">Falta preencher: {faltas.join(", ")}.</p>}
        </div>
        <div className="grid gap-2 border-t border-border px-5 py-3 sm:flex sm:justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={salvar.isPending}>Cancelar</Button>
          <Button onClick={enviar} disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RescisaoCard({ r, painel, contratoSelecionado, empresaId, readOnly, onMudou }: { r: Row; painel: Painel; contratoSelecionado: Contratacao | undefined; empresaId: unknown; readOnly?: boolean | undefined; onMudou: () => void }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const status = String(r["status"] ?? "");
  const motivo = MOTIVOS.find((m) => m.value === r["motivo"]);
  const data = String(r["data_solicitacao"] ?? "").slice(0, 10) || hoje();
  const contrato = painel.contratacoes.find((c) => (c.oferta_id ?? null) === (r["oferta_id"] ?? null) && c.apto);
  const plano: CalculoRescisao = useMemo(() => calcularRescisao(contrato ?? {}, data, painel.titulos), [contrato, data, painel.titulos]);
  const pilares = (r["pilares"] ?? {}) as Record<string, string>;
  const areas = (r["areas_falha"] ?? []) as string[];

  const acao = useMutation({
    mutationFn: async (tipo: "efetivar" | "retido" | "descartado" | "vincular") => {
      const { error } = tipo === "efetivar"
        ? await rpc("fn_rescisao_efetivar", { p_id: r["id"], p_empresa_id: empresaId ?? null, p_cancelar: plano.cancelar.map((t) => t.id), p_novos: plano.novos, p_calculo: { ...plano, cancelar: plano.cancelar.map((t) => t.id) } })
        : tipo === "vincular" ? await rpc("fn_rescisao_vincular_contrato", { p_id: r["id"], p_empresa_id: empresaId ?? null, p_oferta_id: contratoSelecionado?.oferta_id ?? null })
        : await rpc("fn_rescisao_status", { p_id: r["id"], p_status: tipo, p_empresa_id: empresaId ?? null });
      if (error) throw new Error(error.message);
      return tipo;
    },
    onSuccess: (tipo) => {
      toast.success(tipo === "efetivar" ? "Rescisão efetivada no Contas a Receber." : "Situação atualizada.");
      if (tipo === "efetivar") { void qc.invalidateQueries({ queryKey: ["table", "financeiro_titulos"] }); void qc.invalidateQueries({ queryKey: ["crm_timeline"] }); }
      onMudou();
    },
    onError: (e: Error) => toast.error(faltaScript(e.message) ? ERRO_SCRIPT : e.message),
  });

  async function efetivar() {
    const ok = await confirmar({
      title: "Efetivar rescisão",
      description: `Serão cancelados ${plano.cancelar.length} mensalidade(s) do contrato selecionado com vencimento após ${formatDate(plano.dataCorte)} e lançados ${plano.novos.length} título(s) de acerto (${formatBRL(plano.totalAcerto)}). Parcelas de produtos e serviços pontuais serão mantidas. Boletos já registrados no banco precisam ser baixados no banco. Continuar?`,
      confirmText: "Efetivar",
    });
    if (ok) acao.mutate("efetivar");
  }
  const copiar = async () => { await navigator.clipboard.writeText(linkRescisao(String(r["token"]))); toast.success("Link copiado."); };

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{motivo?.label ?? (status === "aguardando_cliente" ? "Aguardando resposta do síndico" : "—")}</p>
          <p className="text-xs text-muted-foreground">
            {CANAIS.find((c) => c.value === r["canal"])?.label ?? String(r["canal"] ?? "")} · {formatDate(r["data_solicitacao"] ?? r["created_at"])}
            {r["nps"] != null && <> · NPS {String(r["nps"])}</>}
            {r["classificacao"] ? <> · {String(r["classificacao"])}</> : null}
          </p>
        </div>
        <Badge variant={status === "efetivado" ? "secondary" : status === "em_retencao" ? "default" : "outline"} className="shrink-0">{STATUS_RESCISAO[status] ?? status}</Badge>
      </div>
      {status === "em_retencao" && <p className="flex gap-2 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />Cliente ainda avaliando: oportunidade de retenção — o comercial deve entrar em contato com uma proposta.</p>}
      {r["validar_gestor"] === true && <p className="flex gap-2 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />Motivo externo com nota abaixo de 7: fazer contato rápido de validação com o gestor.</p>}
      {!contrato && !r["oferta_id"] && (status === "respondido" || status === "em_retencao") && <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-sm">
        <p>Solicitação antiga sem contrato identificado. Selecione a recorrência correta acima e confirme o vínculo antes de efetivar. Nenhuma parcela de produto será cancelada.</p>
        {!readOnly && <Button size="sm" variant="outline" disabled={acao.isPending || !contratoSelecionado?.oferta_id} onClick={async () => {
          if (await confirmar({ title: "Vincular contrato à solicitação", description: `Esta solicitação será vinculada ao contrato ${contratoSelecionado?.numero ?? "selecionado"}. Os custos serão recalculados antes da efetivação.`, confirmText: "Vincular" })) acao.mutate("vincular");
        }}>Vincular ao contrato selecionado</Button>}
      </div>}
      {aberto && status !== "aguardando_cliente" && (
        <div className="space-y-1 rounded-md bg-muted/40 p-3 text-sm">
          <p><b>Respondente:</b> {String(r["respondente_nome"] ?? "—")} ({String(r["respondente_cargo"] ?? "—")}) · {String(r["contato"] ?? "")}</p>
          {r["motivo_outro"] ? <p><b>Outro motivo:</b> {String(r["motivo_outro"])}</p> : null}
          <p><b>Áreas:</b> {areas.length ? areas.map((a) => AREAS_FALHA.find((x) => x.value === a)?.label ?? a).join("; ") : "—"}</p>
          <p><b>Pilares:</b> {PILARES.map((p) => `${p.label}: ${pilares[p.value] ?? "—"}`).join(" · ")}</p>
          <p><b>Decisão:</b> {r["decisao"] === "avaliando" ? "Ainda avaliando" : "Definitiva"}</p>
          {r["sugestao"] ? <p><b>O que poderia ser diferente:</b> {String(r["sugestao"])}</p> : null}
          {r["observacao"] ? <p><b>Observação:</b> {String(r["observacao"])}</p> : null}
          {r["aceite_em"] ? <p className="text-xs text-muted-foreground">Ciência das condições em {new Date(String(r["aceite_em"])).toLocaleString("pt-BR")}</p> : null}
          {status === "efetivado" && <p><b>Financeiro:</b> {String(r["titulos_cancelados"])} título(s) cancelado(s), {String(r["titulos_criados"])} lançado(s).</p>}
        </div>
      )}
      {aberto && (status === "respondido" || status === "em_retencao") && <ResumoCustos c={plano} />}
      <div className="grid gap-2 sm:flex sm:flex-wrap sm:justify-end">
        {status === "aguardando_cliente" && <Button size="sm" variant="outline" onClick={() => void copiar()}><Copy className="mr-2 h-4 w-4" /> Copiar link</Button>}
        {status !== "aguardando_cliente" && <Button size="sm" variant="outline" onClick={() => setAberto(!aberto)}>{aberto ? "Ocultar detalhes" : "Ver diagnóstico e acerto"}</Button>}
        {(status === "respondido" || status === "em_retencao") && !readOnly && (
          <>
            <Button size="sm" variant="outline" disabled={acao.isPending} onClick={() => acao.mutate("retido")}>Cliente retido</Button>
            <Button size="sm" variant="destructive" disabled={acao.isPending || !contrato || !plano.completo} onClick={() => void efetivar()}>Efetivar rescisão</Button>
          </>
        )}
        {status !== "efetivado" && status !== "descartado" && !readOnly && (
          <Button size="sm" variant="ghost" disabled={acao.isPending} onClick={async () => { if (await confirmar({ title: "Descartar pedido", description: "O pedido deixa de valer e o link do síndico é desativado." })) acao.mutate("descartado"); }}>Descartar</Button>
        )}
      </div>
    </div>
  );
}
