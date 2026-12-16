import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { Check, Clock, ExternalLink, FilePlus2, Info, Mail, Phone, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AcaoIcone } from "@/components/condominios/AcaoIcone";
import { avisar, confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { CartaoIndicador, FaixaIndicadores, COR_SITUACAO as COR_INDICADOR, corIndicador } from "@/components/layout/FaixaIndicadores";
import {
  demandasPendentes, erroCarteira, estadoServico, FILTRO_VAZIO, filtrarCarteira, lerDemandas, lerPainel, nomeCliente, planosDoCliente,
  resumoCarteira, ROTULO_SITUACAO, SEM_CLASSIFICACAO, SEM_PLANO, textoSobreCor, type ClienteCarteira, type ColunaCarteira, type Contato, type DemandaCarteira, type SituacaoDemanda,
} from "@/lib/painel-carteira";

const dataBR = (iso: string) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—");
const rpc = (nome: string, args?: Record<string, unknown>) => supabase.rpc(nome as never, (args ?? {}) as never);

function LinhaContato({ titulo, c }: { titulo: string; c: Contato | null }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{titulo}</p>
      {c ? (
        <div className="space-y-0.5 text-sm">
          <p className="font-medium">{c.nome || "—"}</p>
          {c.celular && <a className="flex items-center gap-1.5 text-primary hover:underline" href={`https://wa.me/55${c.celular.replace(/\D/g, "")}`} target="_blank" rel="noreferrer"><Phone className="size-3.5" />{c.celular}</a>}
          {c.email && <a className="flex items-center gap-1.5 break-all text-primary hover:underline" href={`mailto:${c.email}`}><Mail className="size-3.5 shrink-0" />{c.email}</a>}
        </div>
      ) : <p className="text-sm text-muted-foreground">Não informado</p>}
    </div>
  );
}

/** Nome, classificação em etiqueta e o (i) com endereço, síndico e gerente. */
function NomeCliente({ c }: { c: ClienteCarteira }) {
  const local = [c.endereco, [c.cidade, c.uf].filter(Boolean).join(" / ")].filter(Boolean).join(" · ");
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="min-w-0">
        <p className="truncate font-medium" title={nomeCliente(c)}>{nomeCliente(c)}</p>
        {c.classificacao && <Badge variant="secondary" className="mt-1 max-w-full whitespace-normal break-words text-[11px] font-normal">{c.classificacao}</Badge>}
        {c.revendedor && <p className="truncate text-xs text-muted-foreground">Por {c.revendedor}</p>}
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" aria-label={`Contatos de ${nomeCliente(c)}`}>
            <Info className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] space-y-3">
          <div>
            <p className="font-semibold">{nomeCliente(c)}</p>
            {c.fantasia && c.nome && c.fantasia !== c.nome && <p className="text-xs text-muted-foreground">{c.nome}</p>}
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Endereço</p>
            <p className="text-sm">{local || "Não informado"}</p>
          </div>
          <LinhaContato titulo="Síndico" c={c.sindico} />
          <LinhaContato titulo="Gerente" c={c.gerente} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** (i) do serviço: mostra a descrição cadastrada em "Descrição padrão na Oferta". */
function InfoServico({ itens, rotulo }: { itens: ColunaCarteira[]; rotulo: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-6 shrink-0 text-muted-foreground" aria-label={`Descrição de ${rotulo}`}>
          <Info className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[70vh] w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto text-left normal-case tracking-normal">
        {itens.map((k) => (
          <div key={k.itemId}>
            <p className="font-semibold text-foreground">{k.nome}</p>
            <p className={cn("whitespace-pre-line break-words text-sm font-normal", k.descricao ? "text-foreground" : "text-muted-foreground")}>
              {k.descricao || "Sem descrição cadastrada."}
            </p>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function BotaoServico({ estado, rotulo, onClick, ocupado }: { estado: ReturnType<typeof estadoServico>; rotulo: string; onClick: () => void; ocupado: boolean }) {
  const texto = estado === "ativo" ? "contratado" : estado === "pendente" ? "Oferta solicitada" : "não contratado";
  return (
    <button
      type="button"
      disabled={ocupado}
      onClick={onClick}
      aria-label={`${rotulo}: ${texto}`}
      title={`${rotulo}: ${texto}`}
      className={cn(
        "inline-flex size-8 select-none items-center justify-center rounded-md border text-xs font-bold transition-opacity hover:opacity-85 focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50",
        estado === "ativo" && "border-success bg-success text-success-foreground",
        estado === "pendente" && "border-warning bg-warning text-warning-foreground",
        estado === "desligado" && "border-destructive bg-destructive text-destructive-foreground",
      )}
    >
      {estado === "ativo" ? <Check className="size-4" /> : estado === "pendente" ? <Clock className="size-4" /> : <X className="size-4" />}
    </button>
  );
}

const COR_SITUACAO: Record<SituacaoDemanda, string> = {
  pendente: "border-warning bg-warning/15 text-warning-foreground",
  em_oferta: "border-primary/40 bg-primary/10 text-primary",
  concluida: "border-success bg-success/15 text-success",
  descartada: "border-border bg-muted text-muted-foreground",
};

export default function PainelCarteira() {
  const { empresa, empresaContextoId } = useAuth();
  const empresaId = String(empresaContextoId ?? empresa?.["id"] ?? "");
  if (!empresaId || String(empresa?.["id"] ?? "") !== empresaId) {
    return <p className="text-sm text-muted-foreground">Carregando a empresa…</p>;
  }
  return <CarteiraDaEmpresa key={empresaId} empresaId={empresaId} />;
}

function CarteiraDaEmpresa({ empresaId }: { empresaId: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [visao, setVisao] = useState<"carteira" | "demandas">("carteira");
  const [f, setF] = useState(FILTRO_VAZIO);
  const [fSit, setFSit] = useState<"abertas" | "todas">("abertas");
  const [ocupado, setOcupado] = useState("");

  const painelQ = useQuery({
    queryKey: ["carteira", "painel", empresaId],
    retry: false,
    queryFn: async () => {
      const { data, error } = await rpc("fn_carteira_painel", { p_empresa_id: empresaId });
      if (error) throw error;
      return lerPainel(data);
    },
  });
  const demandasQ = useQuery({
    queryKey: ["carteira", "demandas", empresaId],
    retry: false,
    queryFn: async () => {
      const { data, error } = await rpc("fn_carteira_demandas", { p_empresa_id: empresaId });
      if (error) throw error;
      return lerDemandas(data);
    },
  });
  const painel = painelQ.data;
  const colunas = painel?.colunas ?? [];
  const clientes = painel?.clientes ?? [];
  const demandas = demandasQ.data ?? [];
  const planos = colunas.filter((k) => k.papel === "plano");
  const servicos = colunas.filter((k) => k.papel === "servico");
  const geraOferta = Boolean(painel?.fornecedora && painel.gestor);
  const aguardando = demandasPendentes(demandas);

  const classificacoes = useMemo(() => [...new Set(clientes.map((c) => c.classificacao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [clientes]);
  const linhas = useMemo(() => filtrarCarteira(clientes, colunas, f), [clientes, colunas, f]);
  const resumo = useMemo(() => resumoCarteira(clientes, colunas), [clientes, colunas]);
  const demandasVisiveis = demandas.filter((d) => fSit === "todas" || d.situacao === "pendente" || d.situacao === "em_oferta");

  const recarregar = () => Promise.all([qc.invalidateQueries({ queryKey: ["carteira", "painel", empresaId] }), qc.invalidateQueries({ queryKey: ["carteira", "demandas", empresaId] })]);
  const abrirOferta = (clienteId: string, itemId: string, nome: string) => navigate({ to: "/orcamentos", search: { abrir: "novo", cliente: clienteId, item: itemId, nome } });

  const clicar = async (c: ClienteCarteira, k: ColunaCarteira) => {
    const estado = estadoServico(c, k.itemId);
    const quem = nomeCliente(c);
    if (estado === "ativo") {
      await avisar({ title: `${k.nome} contratado`, description: `${quem} tem este serviço${c.ativos[k.itemId] ? ` pela Oferta ${c.ativos[k.itemId]}` : ""}.` });
      return;
    }
    if (estado === "pendente") {
      if (geraOferta) { setVisao("demandas"); return; }
      await avisar({ title: "Oferta já solicitada", description: `O pedido de ${k.nome} para ${quem} está aguardando a Oferta. Acompanhe em Demandas.` });
      return;
    }
    const atual = k.papel === "plano" ? planosDoCliente(c, colunas).map((x) => x.nome).join(", ") : "";
    const troca = atual ? ` O plano atual (${atual}) continua valendo até a nova Oferta ser ganha.` : "";
    let obs: string | null = "";
    if (geraOferta) {
      const ok = await confirmar({
        title: "Deseja gerar uma Oferta para este cliente?",
        description: `${k.nome} para ${quem}.${troca} A Oferta abre preenchida para você revisar; nada é contratado nem cobrado automaticamente.`,
        confirmText: "Gerar Oferta",
      });
      if (!ok) return;
    } else {
      obs = await perguntar({
        title: `Solicitar ${k.nome} para ${quem}?`,
        description: `O pedido vai para a equipe comercial, que gera a Oferta para o cliente.${troca} Nada é contratado nem cobrado agora.`,
        placeholder: "Observação para a equipe comercial (opcional)",
        required: false,
        multiline: true,
        confirmText: "Solicitar Oferta",
      });
      if (obs === null) return;
    }
    setOcupado(`${c.id}:${k.itemId}`);
    const { error } = await rpc("fn_carteira_demanda_criar", { p_cliente: c.id, p_item: k.itemId, p_observacao: obs, p_empresa_id: empresaId });
    setOcupado("");
    if (error) { toast.error(erroCarteira(error)); return; }
    await recarregar();
    if (geraOferta) { void abrirOferta(c.id, k.itemId, quem); return; }
    toast.success("Pedido enviado.", { description: "A equipe comercial vai gerar a Oferta. Acompanhe em Demandas." });
  };

  const descartar = async (d: DemandaCarteira) => {
    const motivo = await perguntar({
      title: "Descartar esta demanda?",
      description: `${d.servico} para ${d.cliente}. Quem pediu verá o motivo e poderá solicitar novamente.`,
      placeholder: "Motivo",
      required: true,
      destructive: true,
      confirmText: "Descartar",
    });
    if (!motivo) return;
    const { error } = await rpc("fn_carteira_demanda_descartar", { p_id: d.id, p_motivo: motivo, p_empresa_id: empresaId });
    if (error) { toast.error(erroCarteira(error)); return; }
    toast.success("Demanda descartada.");
    await recarregar();
  };

  if (painelQ.isLoading) return <p className="text-sm text-muted-foreground">Carregando a carteira…</p>;
  if (painelQ.isError) return <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{erroCarteira(painelQ.error)}</p>;

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border p-0.5" role="tablist" aria-label="Visão do painel">
          <Button role="tab" aria-selected={visao === "carteira"} variant={visao === "carteira" ? "secondary" : "ghost"} size="sm" onClick={() => setVisao("carteira")}>Carteira</Button>
          <Button role="tab" aria-selected={visao === "demandas"} variant={visao === "demandas" ? "secondary" : "ghost"} size="sm" onClick={() => setVisao("demandas")}>
            Demandas
            {aguardando > 0 && <Badge className="ml-1.5 bg-warning text-warning-foreground" aria-label={`${aguardando} aguardando Oferta`}>{aguardando}</Badge>}
          </Button>
        </div>
        <Button variant="outline" size="sm" onClick={() => void recarregar()}><RefreshCw className="mr-1 size-4" />Atualizar</Button>
      </div>

      {visao === "carteira" && (
        <>
          <FaixaIndicadores rotulo="Indicadores da carteira" className="sm:grid-cols-3 lg:grid-cols-6">
            <Kpi titulo="Clientes" valor={String(resumo.clientes)} cor={corIndicador(0)} />
            {planos.length > 0 && <Kpi cor={corIndicador(1)} titulo="Com plano" valor={String(resumo.comPlano)} detalhe={resumo.clientes ? `${Math.round((resumo.comPlano / resumo.clientes) * 100)}%` : ""} />}
            {resumo.porColuna.filter((k) => k.papel === "servico").map((k, i) => <Kpi key={k.itemId} cor={corIndicador(i + 2)} titulo={k.nome} valor={String(k.ativos)} detalhe={`${k.pct}%`} />)}
            <Kpi titulo="Ofertas solicitadas" valor={String(resumo.pedidos)} cor={COR_INDICADOR.amarelo} destaque={resumo.pedidos > 0} />
          </FaixaIndicadores>

          {colunas.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              Nenhum serviço foi marcado para o painel. O perfil Master escolhe em Produtos e Serviços, no cadastro do serviço recorrente, em “Painel da Carteira”.
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="cart_busca" className="mb-1.5 block text-xs uppercase tracking-wide text-muted-foreground">Buscar</Label>
              <Input id="cart_busca" value={f.busca} onChange={(e) => setF({ ...f, busca: e.target.value })} placeholder="Nome, cidade, síndico ou revendedor" />
            </div>
            <div>
              <Label htmlFor="cart_class" className="mb-1.5 block text-xs uppercase tracking-wide text-muted-foreground">Classificação</Label>
              <Select value={f.classificacao} onValueChange={(v) => setF({ ...f, classificacao: v })}>
                <SelectTrigger id="cart_class" aria-label="Classificação"><SelectValue /></SelectTrigger>
                <SelectContent sort={false}>
                  <SelectItem value="todos">Todas</SelectItem>
                  {clientes.some((c) => !c.classificacao) && <SelectItem value={SEM_CLASSIFICACAO}>Sem classificação</SelectItem>}
                  {classificacoes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="cart_plano" className="mb-1.5 block text-xs uppercase tracking-wide text-muted-foreground">Plano ou serviço</Label>
              <Select value={f.plano} onValueChange={(v) => setF({ ...f, plano: v })}>
                <SelectTrigger id="cart_plano" aria-label="Plano ou serviço"><SelectValue /></SelectTrigger>
                <SelectContent sort={false}>
                  <SelectItem value="todos">Todos</SelectItem>
                  {planos.length > 0 && <SelectItem value={SEM_PLANO}>Sem plano</SelectItem>}
                  {[...colunas].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((k) => <SelectItem key={k.itemId} value={k.itemId}>{k.nome}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <p className="text-sm text-muted-foreground">{linhas.length} de {clientes.length} cliente(s)</p>

          {/* Computador: matriz */}
          <div className="hidden min-w-0 overflow-x-auto rounded-lg border md:block">
            <table className="w-full table-fixed text-sm" style={{ minWidth: 260 + (planos.length ? 132 : 0) + servicos.length * 108 + 112 }}>
              <colgroup>
                <col style={{ width: 260 }} />
                {planos.length > 0 && <col style={{ width: 132 }} />}
                {servicos.map((k) => <col key={k.itemId} />)}
                <col style={{ width: 112 }} />
              </colgroup>
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2">Cliente</th>
                  {planos.length > 0 && <th scope="col" className="px-3 py-2"><span className="inline-flex items-center gap-0.5">Plano<InfoServico itens={planos} rotulo="planos" /></span></th>}
                  {servicos.map((k) => <th key={k.itemId} scope="col" className="px-2 py-2 text-center"><span className="flex items-center justify-center gap-0.5"><span className="min-w-0 whitespace-normal break-normal hyphens-none">{k.nome}</span><InfoServico itens={[k]} rotulo={k.nome} /></span></th>)}
                  <th scope="col" className="px-3 py-2">Laudo técnico</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {linhas.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2"><NomeCliente c={c} /></td>
                    {planos.length > 0 && <td className="px-2 py-2"><CelulaPlano c={c} planos={planos} colunas={colunas} ocupado={ocupado} onClick={clicar} /></td>}
                    {servicos.map((k) => (
                      <td key={k.itemId} className="px-2 py-2 text-center">
                        <BotaoServico estado={estadoServico(c, k.itemId)} rotulo={k.nome} ocupado={ocupado === `${c.id}:${k.itemId}`} onClick={() => void clicar(c, k)} />
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-3 py-2">{dataBR(c.laudo)}</td>
                  </tr>
                ))}
                {linhas.length === 0 && <tr><td colSpan={2 + servicos.length + (planos.length ? 1 : 0)} className="px-3 py-8 text-center text-muted-foreground">Nenhum cliente encontrado.</td></tr>}
              </tbody>
            </table>
          </div>

          {/* Celular: um cartão por cliente */}
          <ul className="space-y-2 md:hidden">
            {linhas.map((c) => (
              <li key={c.id} className="min-w-0 space-y-3 rounded-lg border p-3">
                <NomeCliente c={c} />
                {planos.length > 0 && (
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-sm">
                    <span className="inline-flex min-w-0 items-center gap-0.5 text-muted-foreground">Plano<InfoServico itens={planos} rotulo="planos" /></span>
                    <CelulaPlano c={c} planos={planos} colunas={colunas} ocupado={ocupado} onClick={clicar} />
                  </div>
                )}
                {servicos.map((k) => (
                  <div key={k.itemId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-sm">
                    <span className="flex min-w-0 items-center gap-0.5"><span className="min-w-0 truncate">{k.nome}</span><InfoServico itens={[k]} rotulo={k.nome} /></span>
                    <BotaoServico estado={estadoServico(c, k.itemId)} rotulo={k.nome} ocupado={ocupado === `${c.id}:${k.itemId}`} onClick={() => void clicar(c, k)} />
                  </div>
                ))}
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Laudo técnico</span>
                  <span>{dataBR(c.laudo)}</span>
                </div>
              </li>
            ))}
            {linhas.length === 0 && <li className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nenhum cliente encontrado.</li>}
          </ul>
        </>
      )}

      {visao === "demandas" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <p className="min-w-0 text-sm text-muted-foreground">
              {painel?.fornecedora
                ? "Pedidos de Oferta feitos no painel. Gere a Oferta para o cliente a partir de cada pedido."
                : "Pedidos que a sua empresa enviou. A equipe comercial gera a Oferta para o cliente."}
            </p>
            <div className="inline-flex rounded-md border p-0.5">
              <Button variant={fSit === "abertas" ? "secondary" : "ghost"} size="sm" onClick={() => setFSit("abertas")}>Em aberto</Button>
              <Button variant={fSit === "todas" ? "secondary" : "ghost"} size="sm" onClick={() => setFSit("todas")}>Todas</Button>
            </div>
          </div>
          {demandasQ.isError && <p role="alert" className="text-sm text-destructive">{erroCarteira(demandasQ.error)}</p>}
          {demandasQ.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p> : demandasVisiveis.length === 0 ? (
            <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nenhuma demanda {fSit === "abertas" ? "em aberto" : "registrada"}.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {demandasVisiveis.map((d) => (
                <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 p-3">
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium"><span className="break-words">{d.cliente}</span> <span className="font-normal text-muted-foreground">· {d.servico}</span></p>
                    <p className="text-xs text-muted-foreground">
                      {[d.solicitanteEmpresa, d.solicitante].filter(Boolean).join(" · ") || "—"} · {d.criadaEm ? new Date(d.criadaEm).toLocaleDateString("pt-BR") : ""}
                    </p>
                    {d.observacao && <p className="break-words text-sm">{d.observacao}</p>}
                    {d.situacao === "descartada" && d.motivo && <p className="break-words text-sm text-muted-foreground">Motivo: {d.motivo}</p>}
                    <Badge variant="outline" className={COR_SITUACAO[d.situacao]}>
                      {ROTULO_SITUACAO[d.situacao]}{d.ofertaNumero && d.situacao !== "descartada" ? ` · ${d.ofertaNumero}` : ""}
                    </Badge>
                  </div>
                  {d.podeResolver && (
                    <div className="flex shrink-0 items-center">
                      {d.situacao === "pendente" && <AcaoIcone titulo="Gerar Oferta" destaque onClick={() => void abrirOferta(d.clienteId, d.itemId, d.cliente)}><FilePlus2 className="size-4" /></AcaoIcone>}
                      {d.ofertaId && d.situacao !== "descartada" && <AcaoIcone titulo="Abrir Oferta" onClick={() => void navigate({ to: "/orcamentos", search: { abrir: d.ofertaId } })}><ExternalLink className="size-4" /></AcaoIcone>}
                      {(d.situacao === "pendente" || d.situacao === "em_oferta") && <AcaoIcone titulo="Descartar" destrutivo onClick={() => void descartar(d)}><X className="size-4" /></AcaoIcone>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Kpi({ titulo, valor, detalhe, destaque, cor }: { titulo: string; valor: string; detalhe?: string; destaque?: boolean; cor: string }) {
  return <CartaoIndicador rotulo={titulo} valor={valor} detalhe={detalhe} destaque={destaque} cor={cor} />;
}

/** Bolinha com a cor escolhida para o plano; some dentro do seletor já pintado com a mesma cor. */
function PontoCor({ cor }: { cor: string }) {
  return cor ? <span aria-hidden className="mr-1.5 inline-block size-2.5 shrink-0 rounded-full align-middle" style={{ backgroundColor: cor }} /> : null;
}

/** Plano ativo numa lista: vem o que está contratado; escolher outro pede a Oferta (o plano só muda quando ela é ganha). */
function CelulaPlano({ c, planos, colunas, ocupado, onClick }: {
  c: ClienteCarteira; planos: ColunaCarteira[]; colunas: ColunaCarteira[]; ocupado: string; onClick: (c: ClienteCarteira, k: ColunaCarteira) => Promise<void>;
}) {
  const tem = planosDoCliente(c, colunas);
  const atual = tem[0]?.itemId ?? "";
  const cor = tem[0]?.cor ?? "";
  const pedidos = planos.filter((k) => estadoServico(c, k.itemId) === "pendente");
  return (
    <div className="min-w-0 space-y-1">
      <Select value={atual} disabled={ocupado.startsWith(`${c.id}:`)} onValueChange={(v) => {
        const k = planos.find((x) => x.itemId === v);
        if (k && v !== atual) void onClick(c, k);
      }}>
        <SelectTrigger aria-label={`Plano de ${nomeCliente(c)}`} title={tem[0]?.nome || "Sem plano"} className={cn("h-8 w-fit max-w-full gap-1 rounded-full px-2.5 text-xs [&>span]:truncate", atual ? "font-semibold" : "bg-muted/50 text-muted-foreground", atual && !cor && "border-success bg-success/10 text-success")}
          style={cor ? { backgroundColor: cor, borderColor: cor, color: textoSobreCor(cor) } : undefined}>
          <SelectValue placeholder="Sem plano">{tem[0]?.nome || "Sem plano"}</SelectValue>
        </SelectTrigger>
        <SelectContent searchable>
          {planos.map((k) => <SelectItem key={k.itemId} value={k.itemId}><PontoCor cor={k.cor} />{k.nome}</SelectItem>)}
        </SelectContent>
      </Select>
      {tem.length > 1 && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          Também:{tem.slice(1).map((k) => <span key={k.itemId} className="inline-flex items-center"><PontoCor cor={k.cor} />{k.nome}</span>)}
        </p>
      )}
      {pedidos.length > 0 && (
        <p className="flex items-center gap-1 text-xs text-warning-foreground"><Clock className="size-3 shrink-0" />Oferta solicitada: {pedidos.map((k) => k.nome).join(", ")}</p>
      )}
    </div>
  );
}
