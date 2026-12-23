import { useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertCircle, Ban, Forward, RefreshCw, Send } from "lucide-react";
import { DataTable, type Column } from "@/components/data-table/DataTable";
import { FilterInput, FilterSelect } from "@/components/data-table/FilterField";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { useAudit } from "@/lib/audit";
import { rowId, useDeleteRecord } from "@/lib/crud";
import { matchesAny } from "@/lib/input-masks";
import { pendenciasNota, statusNota, STATUS_NOTA } from "@/lib/notas-fiscais";
import { formatBRL, formatDate } from "@/lib/orcamentos";
import { pick, type Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { fiscalRpc, acaoFiscal } from "@/lib/fiscal-api";
import { GerarNotasDialog } from "@/components/financeiro/GerarNotasDialog";
import { invalidarFiscal } from "@/lib/fiscal-cache";
import { configurarFilaFiscal, filaFiscal } from "@/lib/fiscal-fila";
import { DocumentosNotaFiscal } from '@/components/financeiro/DocumentosNotaFiscal';
import { AuditoriaTituloDialog } from "@/components/financeiro/AuditoriaTituloDialog";
import { ReenviarNotaDialog } from '@/components/financeiro/ReenviarNotaDialog';
import { BarraAcoesLote, type AcaoLote } from '@/components/data-table/AcoesLote';
import { enviarCobrancaDireta, type CanalCobranca } from '@/lib/cobranca-envio';
import { Mail, MessageCircle } from 'lucide-react';
import { useAmbienteFiscal } from '@/hooks/useAmbienteFiscal';
import { AmbienteFiscalAviso } from '@/components/financeiro/AmbienteFiscalAviso';
import { ErroNotaFiscalDialog } from "@/components/financeiro/ErroNotaFiscalDialog";
import { rotuloAmbienteFiscal } from '@/lib/fiscal-ambiente';

export const Route = createFileRoute("/_authenticated/notas_fiscais")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Notas Fiscais — ConectCon HUB" },
      { name: "description", content: "Emissão de NF-e para produtos e NFS-e para serviços, com PDF e XML." },
      { property: "og:title", content: "Notas Fiscais — ConectCon HUB" },
      { property: "og:description", content: "Emissão de NF-e para produtos e NFS-e para serviços, com PDF e XML." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NotasFiscaisPage,
});

function NotasFiscaisPage() {
  const perms = usePagePermissions("/notas_fiscais");
  const { empresaId } = useAudit();
  const qc = useQueryClient();
  const ambienteFiscal = useAmbienteFiscal(empresaId ? String(empresaId) : undefined, perms.canRead);
  const { data: notas = [], isLoading, error: erroNotas } = useQuery({ queryKey: ["fiscal-notas", empresaId], enabled: !!empresaId && perms.canRead, queryFn: () => fiscalRpc("fn_fiscal_notas", { p_empresa_id: empresaId }) });
  const remove = useDeleteRecord("notas_fiscais");
  const [f, setF] = useState({ busca: "", tipo: "todos", status: "todos" });
  const [gerar, setGerar] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [auditoria, setAuditoria] = useState<Row | null>(null);
  const [erroFiscal, setErroFiscal] = useState<Row | null>(null);
  const [reenviar, setReenviar] = useState<Row | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const motivoLote = useRef("");
  const titulosEnviados = useRef(new Set<string>());

  const recarregar = () => invalidarFiscal(qc);
  const rows = useMemo(() => notas.filter(n => matchesAny([n["numero"],n["cliente"],n["documento"],n["oferta_numero"],n["titulo_descricao"]],f.busca) && (f.tipo === "todos" || n["tipo"] === f.tipo) && (f.status === "todos" || n["status"] === f.status)),[notas,f]);
  const acao = async (n: Row, tipo: "emitir" | "consultar" | "cancelar") => {
    const id = String(rowId(n));
    let motivo: string | null = null;
    if (tipo === "emitir") {
      const p = { documento: n["documento"] };
      const pend = pendenciasNota({ tipo: n["tipo"] as "nfe", parceiro_id: (n["parceiro_id"] as string) ?? null, valor: Number(n["valor"] ?? 0), itens: (n["itens"] as never) ?? [] },
        String(pick(p ?? {}, ["documento", "cnpj", "cpf"]) ?? ""));
      if (pend.length) { toast.error(pend.join(" ")); return; }
      try {
        const ambiente = await ambienteFiscal.confirmar();
        if (!(await confirmar({ title: `Emitir nota fiscal em ${ambiente === 'producao' ? 'Produção' : 'Homologação'}?`, description: `${n["tipo"] === "nfe" ? "NF-e" : "NFS-e"} de ${formatBRL(n["valor"])} para ${String(n["cliente"] ?? "—")}. Ambiente: ${rotuloAmbienteFiscal(ambiente)}.` }))) return;
      } catch (e) { toast.error((e as Error).message); return; }
      configurarFilaFiscal(qc);
      const quantidade = filaFiscal.enfileirar(String(empresaId ?? ""), [{ id, status: String(n["status"]), rotulo: `${String(n['cliente'] ?? 'Nota')} · ${formatBRL(n['valor'])}` }]);
      if (quantidade) toast.success("Nota adicionada à fila fiscal.");
      else toast.info("Esta nota já está na fila ou precisa de consulta de status.");
      return;
    }
    if (tipo === "cancelar") {
      motivo = await perguntar({ title: "Cancelar nota fiscal", description: "Informe a justificativa (mínimo 15 caracteres).", multiline: true, required: true });
      if (!motivo) return;
    }
    setOcupado(id);
    try {
      const r = await acaoFiscal(tipo, id, String(empresaId ?? ""), motivo);
      toast.success(tipo === "cancelar" ? "Nota cancelada." : `Status: ${statusNota(r.status).label}`);
    } catch (e) { toast.error((e as Error).message); }
    finally { setOcupado(null); void recarregar(); }
  };

  const reenvioLote = (canal: CanalCobranca): AcaoLote => ({
    label: canal === "email" ? "Reenviar nota ao cliente (e-mail)" : "Reenviar nota ao cliente (WhatsApp)",
    icon: canal === "email" ? <Mail className="h-4 w-4" /> : <MessageCircle className="h-4 w-4" />,
    confirmacao: `Reenviar ${canal === "email" ? "por e-mail" : "pelo WhatsApp"} as {n} nota(s) selecionada(s)? Só notas autorizadas com lançamento em Contas a Receber serão enviadas.`,
    intervalo: 1500, segundoPlano: true,
    preparar: async () => { titulosEnviados.current = new Set(); return true; },
    executar: async (n) => {
      if (n["status"] !== "autorizada") return { ok: false, mensagem: "Nota não autorizada" };
      const t = String(n["titulo_id"] ?? "");
      if (!t) return { ok: false, mensagem: "Emitida por Oferta, sem link" };
      if (titulosEnviados.current.has(t)) return { ok: true, mensagem: "Mesmo título já enviado" };
      await enviarCobrancaDireta(t, canal, crypto.randomUUID(), "");
      titulosEnviados.current.add(t);
      return { ok: true, mensagem: "Enviado" };
    },
  });
  const cancelarLote: AcaoLote = {
    label: "Cancelar nota fiscal", icon: <Ban className="h-4 w-4" />, destrutiva: true, intervalo: 1000, segundoPlano: true,
    confirmacao: "Cancelar {n} nota(s) fiscal(is) na prefeitura/SEFAZ? Esta ação não pode ser desfeita. Só notas autorizadas serão canceladas.",
    preparar: async () => {
      const m = await perguntar({ title: "Justificativa do cancelamento", description: "A mesma justificativa vale para todas as notas (mínimo 15 caracteres).", multiline: true, required: true });
      if (!m) return false;
      if (m.trim().length < 15) { toast.error("A justificativa precisa ter pelo menos 15 caracteres."); return false; }
      motivoLote.current = m.trim(); return true;
    },
    executar: async (n) => {
      if (n["status"] !== "autorizada") return { ok: false, mensagem: "Somente notas autorizadas" };
      await acaoFiscal("cancelar", String(rowId(n)), String(empresaId ?? ""), motivoLote.current);
      void invalidarFiscal(qc);
      return { ok: true, mensagem: "Cancelada" };
    },
  };
  const rotuloNota = (n: Row) => `${n["tipo"] === "nfe" ? "NF-e" : "NFS-e"} ${String(n["numero"] ?? "s/nº")} · ${String(n["cliente"] ?? "")} · ${formatBRL(n["valor"])}`;

  const verErro = (r: Row) => setErroFiscal(r);

  const columns: Column[] = [
    { key: "tipo", header: "Tipo", fields: ["tipo"], render: (r) => <span className="font-semibold">{r["tipo"] === "nfe" ? "NF-e (produto)" : "NFS-e (serviço)"}</span> },
    { key: "numero", header: "Número", fields: ["numero"], render: (r) => <span className="tabular-nums">{String(r["numero"] ?? "—")}</span> },
    { key: "cliente", header: "Cliente", fields: ["parceiro_id"], render: (r) => <span className="block max-w-64 truncate">{String(r["cliente"] ?? "—")}</span> },
    { key: "origem", header: "Origem", fields: ["orcamento_id", "titulo_id"], render: (r) => r["titulo_id"] ? `Contas a Receber — ${r["titulo_descricao"] ?? ""}` : `Oferta ${r["oferta_numero"] ?? "—"}` },
    { key: "valor", header: "Valor", fields: ["valor"], render: (r) => <span className="tabular-nums">{formatBRL(r["valor"])}</span> },
    { key: "data", header: "Registro criado em", fields: ["created_at"], render: (r) => <span title="Criação do registro; não é a data fiscal de emissão nem de envio">{formatDate(r["created_at"])}</span> },
    {
      key: "status", header: "Situação", fields: ["status"],
      render: (r) => {
        const s = statusNota(r["status"]);
        const rotulo = ocupado === String(rowId(r)) ? "Aguarde…" : s.label;
        const cls = cn("rounded-full px-2 py-0.5 text-xs font-semibold", s.badge);
        if (r["status"] === "erro") return <button type="button" title="Ver motivo do erro" className={cn(cls, "inline-flex items-center gap-1 underline-offset-2 hover:underline")} onClick={() => verErro(r)}><AlertCircle className="h-3 w-3" />{rotulo}</button>;
        return <span className={cls}>{rotulo}</span>;
      },
    },
  ];

  if (!perms.loading && !perms.canRead) return <p className="text-muted-foreground text-sm">Você não tem acesso a esta página.</p>;

  return (
    <>
      <AmbienteFiscalAviso ambiente={ambienteFiscal.ambiente} carregando={ambienteFiscal.carregando} atualizar={ambienteFiscal.atualizar} />
      <p className="rounded border bg-muted/40 p-3 text-sm">Registro criado em não é emissão fiscal. A situação Autorizada não comprova envio ao cliente; confira o PDF/XML e o histórico de envios.</p>
      {erroNotas && <p role="alert" className="text-destructive text-sm">{(erroNotas as Error).message}</p>}
      <DataTable
        title="Notas Fiscais"
        columns={columns}
        rows={rows}
        loading={isLoading}
        getValue={(row, keys) => pick(row, keys)}
        rowKey={(row, i) => String(rowId(row) ?? i)}
        onAdd={perms.canCreate ? () => setGerar(true) : undefined}
        selection={{ selected: sel, onChange: setSel }}
        bulkBar={
          <BarraAcoesLote
            tabela="notas_fiscais"
            selecionados={rows.filter((r, i) => sel.has(String(rowId(r) ?? i)))}
            totalFiltrado={rows.length}
            rotulo={rotuloNota}
            onSelecionarTodos={() => setSel(new Set(rows.map((r, i) => String(rowId(r) ?? i))))}
            onLimpar={() => { setSel(new Set()); void recarregar(); }}
            acoes={[reenvioLote("email"), reenvioLote("whatsapp"), ...(perms.canUpdate ? [cancelarLote] : [])]}
          />
        }
        onDelete={perms.canDelete ? (r) => {
          if (filaFiscal.snapshot().some(n => n.id === String(rowId(r)) && ['fila', 'enviando', 'processando', 'aguardando'].includes(n.estado))) { toast.error("Retire o rascunho da fila ou confirme o status antes de excluir."); return; }
          if (["rascunho", "erro"].includes(String(r["status"]))) remove.mutate(r);
          else toast.error("Só é possível excluir rascunhos ou notas com erro.");
        } : undefined}
        rowMenu={(r) => {
          const st = String(r["status"] ?? "rascunho");
          return (
            <>
              {st === "erro" && <DropdownMenuItem onClick={() => verErro(r)}><AlertCircle className="h-4 w-4" />Ver motivo do erro</DropdownMenuItem>}
              {perms.canUpdate && ["rascunho", "erro"].includes(st) && <DropdownMenuItem onClick={() => void acao(r, "emitir")}><Send className="h-4 w-4" />Emitir</DropdownMenuItem>}
              {st === "processando" && <DropdownMenuItem onClick={() => void acao(r, "consultar")}><RefreshCw className="h-4 w-4" />Atualizar status</DropdownMenuItem>}
              {r["titulo_id"] && <DropdownMenuItem onClick={() => setAuditoria(r)}><Mail className="h-4 w-4" />Histórico de envios e acessos</DropdownMenuItem>}
              <DocumentosNotaFiscal nota={r} menu />
              {st === "autorizada" && <DropdownMenuItem onClick={() => setReenviar(r)}><Forward className="h-4 w-4" />Reenviar nota ao cliente</DropdownMenuItem>}
              {perms.canUpdate && st === "autorizada" && <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => void acao(r, "cancelar")}><Ban className="h-4 w-4" />Cancelar nota</DropdownMenuItem>}
            </>
          );
        }}
        filters={
          <>
            <FilterInput label="Buscar" value={f.busca} onChange={(v) => setF({ ...f, busca: v })} placeholder="Número, cliente, CPF/CNPJ ou origem" />
            <FilterSelect label="Tipo" value={f.tipo} onChange={(v) => setF({ ...f, tipo: v })} options={[{ value: "todos", label: "Todos" }, { value: "nfe", label: "NF-e (produtos)" }, { value: "nfse", label: "NFS-e (serviços)" }]} />
            <FilterSelect label="Situação" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={[{ value: "todos", label: "Todas" }, ...Object.entries(STATUS_NOTA).map(([value, s]) => ({ value, label: s.label }))]} />
          </>
        }
      />
      {erroFiscal && <ErroNotaFiscalDialog key={String(rowId(erroFiscal))} erro={String(erroFiscal["erro"] ?? "")} onClose={() => setErroFiscal(null)} />}
      {auditoria && empresaId && <AuditoriaTituloDialog empresaId={String(empresaId)} tituloId={String(auditoria["titulo_id"])} descricao={rotuloNota(auditoria)} verNotas={perms.canRead} onClose={() => setAuditoria(null)} />}
      {reenviar && empresaId && <ReenviarNotaDialog nota={reenviar} empresaId={String(empresaId)} onClose={() => setReenviar(null)} />}
      {gerar && empresaId && <GerarNotasDialog empresaId={String(empresaId)} onClose={() => setGerar(false)} onSaved={() => void recarregar()} />}
    </>
  );
}
