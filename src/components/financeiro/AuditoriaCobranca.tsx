import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Eye, Loader2, Mail, MessageCircle, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatBRL, formatDate } from "@/lib/orcamentos";
import { text } from "@/lib/crud";
import { formatCpfCnpj } from "@/lib/input-masks";
import { rotuloEtapa } from "@/lib/regua-cobranca";
import { CartaoIndicador, FaixaIndicadores, COR_SITUACAO, corIndicador } from "@/components/layout/FaixaIndicadores";

type Envio = { id: string; descricao: string; valor: number; vencimento?: string | null; cliente?: string | null; documento?: string | null; etapa_dias: number; canal: string; destino: string | null; status: string; erro: string | null; enviado_em: string; aberto_em?: string | null; aberturas: number; origem: string };
type Leitura = { envio_id: string; documento: string; lido_em: string };
type Dados = { envios: Envio[]; leituras: Leitura[] };
const eventos: Record<string, string> = { email: "Abertura de e-mail detectada", fatura: "Acessou a fatura", boleto: "Solicitou o boleto", nota: "Solicitou a nota fiscal" };
const estados: Record<string, string> = { enviado: "Aceito pelo provedor", falhou: "Falhou", aberto: "Acesso detectado", pendente: "Aguardando confirmação", incerto: "Envio sem confirmação" };
const fmt = (s: string) => new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const pad = (n: number) => String(n).padStart(2, "0");
const lido = (e: Envio, l: Leitura[]) => e.status === "aberto" || !!e.aberto_em || e.aberturas > 0 || l.length > 0;

export function AuditoriaCobranca() {
  const { empresa } = useAuth();
  const empresaId = text(empresa?.["id"]);
  const hoje = new Date();
  const [mes, setMes] = useState({ a: hoje.getFullYear(), m: hoje.getMonth() });
  const [todos, setTodos] = useState(false);
  const [busca, setBusca] = useState("");
  const [canal, setCanal] = useState("todos");
  const [estado, setEstado] = useState("todos");
  const [origem, setOrigem] = useState("todos");
  const [aberto, setAberto] = useState<string | null>(null);
  const de = todos ? null : `${mes.a}-${pad(mes.m + 1)}-01`;
  const ate = todos ? null : `${mes.a}-${pad(mes.m + 1)}-${pad(new Date(mes.a, mes.m + 1, 0).getDate())}`;
  const query = useQuery({
    queryKey: ["cobranca-auditoria", empresaId, de, ate], enabled: !!empresaId,
    queryFn: async () => {
      let r = await supabase.rpc("fn_cobranca_auditoria" as never, { p_empresa_id: empresaId, p_de: de, p_ate: ate } as never);
      // Procedure antiga (sem período): filtra o mês aqui até rodar o SQL novo.
      if (r.error && /function|p_de|schema cache/i.test(r.error.message)) r = await supabase.rpc("fn_cobranca_auditoria" as never, { p_empresa_id: empresaId } as never);
      if (r.error) throw new Error(r.error.message);
      if (!r.data) throw new Error("Auditoria indisponível.");
      const d = r.data as unknown as Dados;
      if (!de || !ate) return d;
      return { ...d, envios: d.envios.filter((e) => { const x = e.enviado_em.slice(0, 10); return x >= de && x <= ate; }) };
    },
  });
  const leiturasDe = useMemo(() => {
    const m = new Map<string, Leitura[]>();
    for (const l of query.data?.leituras ?? []) m.set(l.envio_id, [...(m.get(l.envio_id) ?? []), l]);
    return m;
  }, [query.data]);
  const termo = busca.toLowerCase().trim();
  const digitos = termo.replace(/\D/g, "");
  const lista = (query.data?.envios ?? []).filter((e) => {
    const ls = leiturasDe.get(e.id) ?? [];
    if (canal !== "todos" && e.canal !== canal) return false;
    if (origem !== "todos" && (origem === "manual") !== (e.origem === "manual")) return false;
    if (estado === "lido" && !lido(e, ls)) return false;
    if (estado === "nao_lido" && (lido(e, ls) || e.status === "falhou" || e.status === "incerto")) return false;
    if (estado === "falha" && e.status !== "falhou" && e.status !== "incerto") return false;
    if (!termo) return true;
    if (digitos.length >= 3 && text(e.documento).replace(/\D/g, "").includes(digitos)) return true;
    return `${e.descricao} ${e.cliente ?? ""} ${e.destino ?? ""}`.toLowerCase().includes(termo);
  });
  const total = lista.length;
  const falhas = lista.filter((e) => e.status === "falhou" || e.status === "incerto").length;
  const lidos = lista.filter((e) => lido(e, leiturasDe.get(e.id) ?? [])).length;
  const pct = (n: number) => (total ? `${Math.round((n / total) * 100)}%` : "—");
  const mover = (d: number) => { setTodos(false); setMes((s) => { const x = new Date(s.a, s.m + d, 1); return { a: x.getFullYear(), m: x.getMonth() }; }); };
  const ehAtual = !todos && mes.a === hoje.getFullYear() && mes.m === hoje.getMonth();

  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1"><Label className="text-xs">Mês do envio</Label>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" aria-label="Mês anterior" onClick={() => mover(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <div className="min-w-44 rounded-md border px-3 py-2 text-center text-sm font-medium">{todos ? "Todos os meses" : `${MESES[mes.m]} / ${mes.a}`}{ehAtual && <Badge className="ml-2" variant="secondary">Mês atual</Badge>}</div>
          <Button size="icon" variant="outline" aria-label="Próximo mês" onClick={() => mover(1)}><ChevronRight className="h-4 w-4" /></Button>
          {!ehAtual && <Button variant="ghost" size="sm" onClick={() => { setTodos(false); setMes({ a: hoje.getFullYear(), m: hoje.getMonth() }); }}>Mês atual</Button>}
          {!todos && <Button variant="ghost" size="sm" onClick={() => setTodos(true)}>Todos</Button>}
        </div></div>
      <div className="min-w-56 flex-1 space-y-1"><Label className="text-xs">Busca</Label>
        <Input aria-label="Pesquisar envios" placeholder="Cliente, CNPJ/CPF, título, e-mail ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
      <Filtro label="Canal" value={canal} onChange={setCanal} options={[["todos", "Todos"], ["email", "E-mail"], ["whatsapp", "WhatsApp"]]} />
      <Filtro label="Leitura" value={estado} onChange={setEstado} options={[["todos", "Todos"], ["falha", "Com falha"], ["lido", "Com acesso"], ["nao_lido", "Sem acesso registrado"]]} />
      <Filtro label="Origem" value={origem} onChange={setOrigem} options={[["todos", "Todas"], ["automatico", "Automático (régua)"], ["manual", "Manual"]]} />
      <Button size="icon" variant="outline" aria-label="Atualizar auditoria" title="Atualizar auditoria" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /></Button>
    </div>

    <p className="rounded border bg-muted/40 p-3 text-xs">Acesso detectado não comprova leitura humana ou download. O destino é o contato do envio, não a identidade de quem abriu. Expanda os acessos para distinguir e-mail, página da fatura, boleto e nota.</p>
    <FaixaIndicadores rotulo="Indicadores dos envios" className="sm:grid-cols-2 md:grid-cols-4">
      <Kpi cor={corIndicador(0)} label="Envios" valor={String(total)} />
      <Kpi cor={corIndicador(1)} label="Clientes" valor={String(new Set(lista.map((e) => e.cliente || e.destino)).size)} />
      <Kpi cor={COR_SITUACAO.verde} label="Com acesso" valor={`${lidos} (${pct(lidos)})`} />
      <Kpi cor={COR_SITUACAO.neutro} label="Falhas" valor={String(falhas)} alerta={falhas > 0} />
    </FaixaIndicadores>

    {query.isPending && <Loader2 aria-label="Carregando envios" className="h-5 w-5 animate-spin" />}
    {query.isError && <p role="alert" className="text-destructive text-sm">Não foi possível carregar os envios: {query.error.message}</p>}
    {!query.isPending && !query.isError && !lista.length && <p className="text-muted-foreground text-sm">Nenhum envio encontrado neste filtro.</p>}
    {!!lista.length && <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-muted-foreground text-left text-xs">
          <tr><th className="p-2">Envio / tentativa</th><th className="p-2">Cliente</th><th className="p-2">Título</th><th className="p-2 text-right">Valor</th><th className="p-2">Canal / destino</th><th className="p-2">Confirmação do provedor</th><th className="p-2">Leitura</th></tr>
        </thead>
        <tbody className="divide-y">{lista.map((e) => {
          const ls = leiturasDe.get(e.id) ?? [];
          const falhou = e.status === "falhou" || e.status === "incerto";
          return [<tr key={e.id} className="align-top">
            <td className="p-2 whitespace-nowrap tabular-nums">{fmt(e.enviado_em)}</td>
            <td className="p-2"><p className="font-medium">{e.cliente || "—"}</p>{e.documento && <p className="text-muted-foreground text-xs tabular-nums">{formatCpfCnpj(e.documento)}</p>}</td>
            <td className="p-2"><p>{e.descricao}</p><p className="text-muted-foreground text-xs">{e.vencimento ? `Vence ${formatDate(e.vencimento)} • ` : ""}{e.origem === "manual" ? "Envio manual" : rotuloEtapa(e.etapa_dias)}</p></td>
            <td className="p-2 text-right whitespace-nowrap tabular-nums">{formatBRL(e.valor)}</td>
            <td className="p-2"><div className="flex items-center gap-1.5">{e.canal === "whatsapp" ? <MessageCircle aria-label="WhatsApp" className="h-4 w-4 shrink-0" /> : <Mail aria-label="E-mail" className="h-4 w-4 shrink-0" />}<span className="break-all text-xs">{e.destino}</span></div></td>
            <td className="p-2"><Badge variant={falhou ? "destructive" : "secondary"}>{estados[e.status] ?? e.status}</Badge>{e.erro && <p className="text-destructive mt-1 text-xs">{e.erro}</p>}</td>
            <td className="p-2 whitespace-nowrap">{lido(e, ls)
              ? <Button size="sm" variant="ghost" className="text-success h-7 px-2" disabled={!ls.length} aria-label="Ver acessos" onClick={() => setAberto(aberto === e.id ? null : e.id)}><Eye className="mr-1 h-4 w-4" />Acesso detectado{ls.length ? ` (${ls.length})` : ""}</Button>
              : <span className="text-muted-foreground text-xs">{falhou ? "—" : "Sem acesso registrado"}</span>}</td>
          </tr>, aberto === e.id && <tr key={`${e.id}-l`}><td colSpan={7} className="bg-muted/30 p-2"><ul className="space-y-1 text-xs">{ls.map((l, i) => <li key={`${l.lido_em}-${i}`}>{fmt(l.lido_em)} — {eventos[l.documento] ?? l.documento}</li>)}</ul></td></tr>];
        })}</tbody>
      </table>
    </div>}
  </div>;
}

function Kpi({ label, valor, alerta, cor }: { label: string; valor: string; alerta?: boolean; cor: string }) {
  return <CartaoIndicador rotulo={label} valor={valor} alerta={alerta} cor={alerta ? COR_SITUACAO.vermelho : cor} />;
}

function Filtro({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return <div className="space-y-1"><Label className="text-xs">{label}</Label>
    <Select value={value} onValueChange={onChange}><SelectTrigger className="w-40" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></div>;
}
