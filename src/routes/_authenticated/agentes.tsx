import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Info, ServerCog } from "lucide-react";
import { AgenteSheet } from "@/components/agentes/AgenteSheet";
import { DataTable, type Column } from "@/components/data-table/DataTable";
import { FilterInput, FilterSelect } from "@/components/data-table/FilterField";
import { CartaoIndicador, COR_SITUACAO, FaixaIndicadores } from "@/components/layout/FaixaIndicadores";
import { useAuth } from "@/hooks/useAuth";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { situacaoHubAgentes } from "@/lib/agentes.functions";
import { empresaUsaAgentes, ROTULO_SISTEMA, ROTULO_STATUS_AGENTE, statusAgente, type SistemaAgente, type StatusAgente } from "@/lib/agentes";
import { rowId, useDeleteRecord, useTableRows } from "@/lib/crud";
import { matchesAny } from "@/lib/input-masks";
import { pick, type Row } from "@/lib/row";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/agentes")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Agentes de Diagnóstico — ConectCon HUB" },
      { name: "description", content: "Servidores locais dos condomínios monitorados: situação, diagnósticos e restauração de serviços sem acesso remoto." },
      { property: "og:title", content: "Agentes de Diagnóstico — ConectCon HUB" },
      { property: "og:description", content: "Diagnóstico e auto-cura dos servidores locais dos condomínios." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AgentesPage,
});

const COR: Record<StatusAgente, string> = { online: "bg-success/15 text-success", offline: "bg-destructive/15 text-destructive", pendente: "bg-muted text-muted-foreground" };
const situacaoDe = (r: Row, agora: Date): StatusAgente =>
  statusAgente({ ativo: r["ativo"] !== false, temToken: !!r["token_prefix"], ultimoHeartbeat: (r["ultimo_heartbeat"] as string | null) ?? null }, agora);

function haQuanto(v: unknown, agora: Date) {
  if (!v) return "Nunca";
  const min = Math.max(0, Math.round((agora.getTime() - new Date(String(v)).getTime()) / 60000));
  if (min < 1) return "Agora";
  if (min < 60) return `Há ${min} min`;
  if (min < 1440) return `Há ${Math.floor(min / 60)} h`;
  return new Date(String(v)).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function AgentesPage() {
  const perms = usePagePermissions("/agentes");
  const { empresa } = useAuth();
  const ligado = empresaUsaAgentes(empresa);
  const qc = useQueryClient();
  const { data: agentes = [], isLoading } = useTableRows("agente_dispositivos", ligado);
  const { data: clientes = [] } = useTableRows("parceiros", ligado);
  const remove = useDeleteRecord("agente_dispositivos");
  const lerSituacao = useServerFn(situacaoHubAgentes);
  const { data: hub } = useQuery({ queryKey: ["agentes", "hub"], queryFn: () => lerSituacao(), enabled: ligado, staleTime: 5 * 60_000 });
  const [f, setF] = useState({ busca: "", status: "todos" });
  const [aberto, setAberto] = useState<{ id: string | null } | null>(null);
  const [agora, setAgora] = useState(() => new Date());

  // Os agentes não avisam a tela a cada sinal de vida: a lista é conferida de minuto em minuto enquanto a tela está visível.
  useEffect(() => {
    if (!ligado) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setAgora(new Date());
      void qc.invalidateQueries({ queryKey: ["table", "agente_dispositivos"] });
    }, 60_000);
    return () => clearInterval(t);
  }, [ligado, qc]);

  const nomeCliente = useMemo(() => new Map(clientes.map((c) => [String(rowId(c)), String(c["nome_fantasia"] || c["nome"] || c["razao_social"] || "")])), [clientes]);
  const contagem = useMemo(() => {
    const c: Record<StatusAgente, number> = { online: 0, offline: 0, pendente: 0 };
    for (const a of agentes) c[situacaoDe(a, agora)] += 1;
    return c;
  }, [agentes, agora]);
  const rows = useMemo(() => agentes
    .filter((a) => matchesAny([a["nome"], a["hostname"], nomeCliente.get(String(a["condominio_id"]))], f.busca) && (f.status === "todos" || situacaoDe(a, agora) === f.status))
    .sort((a, b) => String(a["nome"] ?? "").localeCompare(String(b["nome"] ?? ""), "pt-BR", { numeric: true })), [agentes, f, agora, nomeCliente]);
  const registro = aberto?.id ? agentes.find((a) => String(rowId(a)) === aberto.id) ?? null : null;

  if (!ligado) {
    return (
      <div className="mx-auto max-w-xl space-y-3 rounded-xl border bg-card p-6 text-center">
        <ServerCog className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Agentes de Diagnóstico não estão ativados nesta empresa</h2>
        <p className="text-sm text-muted-foreground">Este recurso é para empresas que atendem condomínios com servidor local. Para usar, abra Empresas, edite esta empresa e ligue a chave “Usa Agentes de Diagnóstico” em Dados gerais.</p>
      </div>
    );
  }

  const columns: Column[] = [
    {
      key: "nome", header: "Agente", fields: ["nome"], sortable: true,
      render: (r) => <div className="min-w-0"><p className="truncate font-medium">{String(r["nome"] ?? "")}</p><p className="truncate text-xs text-muted-foreground">{String(r["hostname"] ?? "") || "Servidor ainda não identificado"}</p></div>,
    },
    { key: "condominio", header: "Condomínio", fields: ["condominio_id"], render: (r) => nomeCliente.get(String(r["condominio_id"])) || "—" },
    {
      key: "status", header: "Situação", fields: ["status"],
      render: (r) => { const s = situacaoDe(r, agora); return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", COR[s])}>{ROTULO_STATUS_AGENTE[s]}</span>; },
    },
    { key: "sinal", header: "Último sinal", fields: ["ultimo_heartbeat"], render: (r) => <span className="whitespace-nowrap">{haQuanto(r["ultimo_heartbeat"], agora)}</span> },
    { key: "sistema", header: "Sistema", fields: ["sistema_operacional"], render: (r) => ROTULO_SISTEMA[r["sistema_operacional"] as SistemaAgente] ?? "—" },
    { key: "versao", header: "Versão", fields: ["versao_agente"], render: (r) => String(r["versao_agente"] ?? "—") },
  ];

  return (
    <div className="space-y-4">
      <FaixaIndicadores rotulo="Situação dos agentes" className="sm:grid-cols-3">
        {([["online", COR_SITUACAO.verde], ["offline", COR_SITUACAO.vermelho], ["pendente", COR_SITUACAO.neutro]] as const).map(([s, cor]) => (
          <CartaoIndicador key={s} rotulo={ROTULO_STATUS_AGENTE[s]} cor={cor} valor={String(contagem[s])}
            aoClicar={() => setF((v) => ({ ...v, status: v.status === s ? "todos" : s }))} ativo={f.status === s} />
        ))}
      </FaixaIndicadores>
      {hub && (!hub.servidor || !hub.hub) && (
        <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>{!hub.servidor
            ? "O servidor do ConectCon está sem a chave de comunicação com o banco (INTERFONE_WHATS_SEGREDO): diagnósticos e simulações não saem até ela ser configurada na hospedagem."
            : "O serviço que conversa com os agentes ainda não foi configurado neste ambiente. Por enquanto só a simulação funciona: ela usa dados de exemplo e aparece sempre identificada."}</span>
        </div>
      )}
      <DataTable
        title="Agentes de Diagnóstico"
        columns={columns}
        rows={rows}
        loading={isLoading}
        getValue={(row, keys) => pick(row, keys)}
        rowKey={(r, i) => String(rowId(r) ?? i)}
        onAdd={perms.canCreate ? () => setAberto({ id: null }) : undefined}
        onEdit={(r) => setAberto({ id: String(rowId(r)) })}
        editReadOnly={!perms.canUpdate}
        onDelete={perms.canDelete ? (r) => remove.mutate(r) : undefined}
        filters={
          <>
            <FilterInput label="Busca" value={f.busca} onChange={(busca) => setF({ ...f, busca })} placeholder="Agente, servidor ou condomínio…" />
            <FilterSelect label="Situação" value={f.status} onChange={(status) => setF({ ...f, status })}
              options={[{ value: "todos", label: "Todos" }, { value: "pendente", label: ROTULO_STATUS_AGENTE.pendente }, { value: "offline", label: "Offline" }, { value: "online", label: "Online" }]} />
          </>
        }
      />
      <AgenteSheet
        open={!!aberto} onOpenChange={(o) => !o && setAberto(null)} record={registro} perms={perms} clientes={clientes}
        onCreated={(id) => setAberto({ id })}
      />
    </div>
  );
}
