import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookmarkPlus, Landmark, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAudit } from "@/lib/audit";
import { useFinanceiroRpc } from "@/lib/financeiro-rpc";
import { coberturaMensal } from "@/lib/cobertura-recorrencia";
import { formatBRL } from "@/lib/orcamentos";
import {
  dadosPerfilCusto, margemNoPreco, mediaCustosFixos, perfisCustoNaoInstalados, precificarServico,
  NOME_PERFIL_CUSTO_MAX, type CampoPerfilCusto, type PerfilCusto,
} from "@/lib/precificacao";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputMoeda } from "@/components/ui/input-moeda";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";

type Campo = CampoPerfilCusto | "horas" | "extras" | "mercado";
type Valores = Record<Campo, string>;
const VAZIO: Valores = {
  salario: "", encargos: "70", beneficios: "", horasMes: "176", eficiencia: "70", custosFixos: "", pessoas: "1",
  horas: "1", extras: "", imposto: "", comissao: "", taxa: "", inadimplencia: "", margem: "", mercado: "",
};
const n = (s: string) => { const x = Number(s.replace(",", ".")); return Number.isFinite(x) ? x : 0; };
const pct = (x: number) => `${x.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
const rpc = (fn: string, args: Record<string, unknown>) => supabase.rpc(fn as never, args as never);

/** Três meses fechados anteriores ao atual: ["2026-09","2026-10","2026-11"]. */
function mesesFechados(hoje: Date): string[] {
  return [3, 2, 1].map((k) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - k, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}
const ultimoDia = (mes: string) => `${mes}-${String(new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0).getDate()).padStart(2, "0")}`;

export type PrecoAplicado = { custo: number; venda?: number; margem?: number; imposto?: number };

/** Preço de um serviço: hora técnica + estrutura rateada + extras, com preço mínimo e preço ideal. */
export function PrecificacaoServicoDialog({ open, onOpenChange, inicial, onAplicar }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  inicial: { imposto: string; margem: string };
  onAplicar: (r: PrecoAplicado) => void;
}) {
  const { empresaId } = useAudit();
  const empresa = empresaId ? String(empresaId) : null;
  const qc = useQueryClient();
  const [v, setV] = useState<Valores>(VAZIO);
  const [meses, setMeses] = useState<string[] | null>(null);
  const [folhaMedia, setFolhaMedia] = useState<{ folha: number; meses: number } | null>(null);
  const set = (k: Campo, valor: string) => setV((s) => ({ ...s, [k]: valor }));

  useEffect(() => {
    if (!open) return;
    setV({ ...VAZIO, imposto: inicial.imposto, margem: inicial.margem });
    setMeses(null);
    setFolhaMedia(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const perfis = useQuery({
    queryKey: ["precificacao_perfis", empresa],
    enabled: open && !!empresa,
    retry: false,
    staleTime: 60_000,
    queryFn: async (): Promise<PerfilCusto[]> => {
      const { data, error } = await rpc("fn_precificacao_perfis", { p_empresa: empresa });
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<Record<string, unknown>>).map((m) => ({
        id: String(m["id"]), nome: String(m["nome"] ?? ""),
        dados: dadosPerfilCusto((m["dados"] && typeof m["dados"] === "object" ? m["dados"] : {}) as Record<string, unknown>),
      }));
    },
  });
  const lista = perfis.data ?? [];
  const semScript = perfis.isError && perfisCustoNaoInstalados(perfis.error.message);
  const falhou = (acao: string, msg: string) => toast.error(acao, {
    description: perfisCustoNaoInstalados(msg) ? "Execute o script conectcon-precificacao-perfis.sql no banco e tente de novo."
      : /row-level security|permiss/i.test(msg) ? "Somente gestores guardam perfis de custo, porque eles contêm salários." : msg,
  });

  const usarPerfil = (id: string) => {
    const p = lista.find((x) => x.id === id);
    if (!p) return;
    setV((s) => ({ ...s, ...p.dados }));
    toast.success(`Perfil "${p.nome}" aplicado`, { description: "Horas e despesas do serviço continuam as que você informou." });
  };
  const salvarPerfil = async () => {
    if (!empresa) return;
    const nome = await perguntar({ title: "Nome do perfil de custo", description: "Ex.: Técnico de campo, Analista de suporte.", required: true });
    if (nome === null) return;
    const limpo = nome.trim();
    if (!limpo || limpo.length > NOME_PERFIL_CUSTO_MAX) { toast.error(`Informe um nome de até ${NOME_PERFIL_CUSTO_MAX} caracteres.`); return; }
    const existente = lista.find((x) => x.nome.trim().toLocaleLowerCase("pt-BR") === limpo.toLocaleLowerCase("pt-BR"));
    if (existente && !await confirmar({ title: `Atualizar o perfil "${existente.nome}"?`, description: "Já existe um perfil com este nome. Ele passará a ter os valores desta tela; serviços já cadastrados não mudam." })) return;
    const { error } = await rpc("fn_precificacao_perfil_salvar", { p_empresa: empresa, p_nome: limpo, p_dados: dadosPerfilCusto(v) });
    if (error) { falhou("Não foi possível salvar o perfil", error.message); return; }
    await qc.invalidateQueries({ queryKey: ["precificacao_perfis"] });
    toast.success(existente ? "Perfil atualizado" : "Perfil salvo", { description: "Ele já pode ser usado em qualquer serviço desta empresa." });
  };
  const excluirPerfil = async (p: PerfilCusto) => {
    if (!await confirmar({ title: `Excluir o perfil "${p.nome}"?`, description: "Os serviços já cadastrados mantêm seus preços.", destructive: true })) return;
    const { error } = await rpc("fn_precificacao_perfil_excluir", { p_id: p.id });
    if (error) { falhou("Não foi possível excluir o perfil", error.message); return; }
    await qc.invalidateQueries({ queryKey: ["precificacao_perfis"] });
    toast.success("Perfil excluído");
  };

  // Despesas fixas pagas: só consulta o Financeiro quando o usuário pede.
  const periodo = meses ? { p_de: `${meses[0]}-01`, p_ate: ultimoDia(meses[meses.length - 1] ?? "") } : { p_de: null, p_ate: null };
  const fin = useFinanceiroRpc("fn_financeiro_titulos_periodo", periodo, open && !!meses, ["precificacao-fixos"]);
  useEffect(() => {
    if (!meses || fin.isFetching || fin.error || !fin.data) return;
    const media = mediaCustosFixos(coberturaMensal(fin.data, [], [], meses, "realizado"));
    setMeses(null);
    if (!media) { toast.warning("Nenhuma despesa fixa paga nos últimos 3 meses fechados."); return; }
    set("custosFixos", String(media.estrutura));
    setFolhaMedia({ folha: media.folha, meses: media.meses });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meses, fin.isFetching, fin.error, fin.data]);
  const erroFin = meses && fin.error ? (fin.error as Error).message : null;

  const r = useMemo(() => precificarServico({
    salario: n(v.salario), encargosPct: n(v.encargos), beneficios: n(v.beneficios), horasMes: n(v.horasMes), eficienciaPct: n(v.eficiencia),
    custosFixosMes: n(v.custosFixos), pessoasProdutivas: n(v.pessoas), horasServico: n(v.horas), extras: n(v.extras),
    impostoPct: n(v.imposto), comissaoPct: n(v.comissao), taxaPct: n(v.taxa), inadimplenciaPct: n(v.inadimplencia), margemPct: n(v.margem),
  }), [v]);
  const margemMercado = r && v.mercado !== "" ? margemNoPreco(n(v.mercado), r.custoTotal, r.deducoesPct) : null;

  const numero = (k: Campo, label: string, ajuda?: string) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`ps-${k}`}>{label}</Label>
      <Input id={`ps-${k}`} type="number" inputMode="decimal" min="0" step="0.01" value={v[k]}
        aria-describedby={ajuda ? `ps-${k}-ajuda` : undefined} onChange={(e) => set(k, e.target.value)} />
      {ajuda && <p id={`ps-${k}-ajuda`} className="text-muted-foreground text-xs">{ajuda}</p>}
    </div>
  );
  const moeda = (k: Campo, label: string, ajuda?: string) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`ps-${k}`}>{label}</Label>
      <InputMoeda id={`ps-${k}`} value={v[k]} aria-describedby={ajuda ? `ps-${k}-ajuda` : undefined} onChange={(val) => set(k, val)} />
      {ajuda && <p id={`ps-${k}-ajuda`} className="text-muted-foreground text-xs">{ajuda}</p>}
    </div>
  );
  const bloco = "space-y-3 rounded-md border p-3";
  const titulo = "text-sm font-semibold leading-none";
  const linha = (rotulo: string, valor: string, forte = false) => (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 text-sm">
      <dt className={forte ? "font-semibold" : "text-muted-foreground"}>{rotulo}</dt>
      <dd className={forte ? "font-semibold tabular-nums" : "tabular-nums"}>{valor}</dd>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col gap-0 p-0 sm:h-auto sm:max-h-[90dvh] sm:max-w-3xl">
        <DialogHeader className="shrink-0 border-b p-4 pr-12 text-left">
          <DialogTitle>Precificar serviço</DialogTitle>
          <DialogDescription>Custo = horas × (hora técnica + estrutura) + despesas do serviço. Os percentuais incidem sobre o preço de venda.</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <section aria-labelledby="ps-perfis" className="space-y-2 rounded-md border bg-muted/30 p-3">
            <h3 id="ps-perfis" className={titulo}>Perfis de custo salvos</h3>
            {semScript ? (
              <p className="text-muted-foreground text-xs">Para guardar estes parâmetros por cargo ou equipe, execute o script <b>conectcon-precificacao-perfis.sql</b> no banco. O cálculo funciona normalmente sem ele.</p>
            ) : perfis.isError ? (
              <p className="text-destructive text-xs">Não foi possível carregar os perfis: {perfis.error.message}</p>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <Select value="" onValueChange={usarPerfil} disabled={!lista.length}>
                    <SelectTrigger className="h-10 w-full" aria-label="Usar um perfil de custo salvo">
                      <SelectValue placeholder={perfis.isLoading ? "Carregando perfis…" : lista.length ? "Usar um perfil salvo…" : "Nenhum perfil salvo ainda"} />
                    </SelectTrigger>
                    <SelectContent searchable>
                      {lista.map((p) => <SelectItem key={p.id} value={p.id}>{p.nome}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="outline" className="h-10" onClick={() => void salvarPerfil()} disabled={!empresa}>
                    <BookmarkPlus className="size-4" aria-hidden="true" /> Salvar como perfil
                  </Button>
                </div>
                {lista.length > 0 && (
                  <ul className="divide-y rounded-md border bg-background" aria-label="Perfis salvos">
                    {lista.map((p) => (
                      <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 py-0.5 pl-3 pr-1">
                        <span className="min-w-0 truncate text-sm" title={p.nome}>{p.nome}</span>
                        <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label={`Excluir o perfil ${p.nome}`} onClick={() => void excluirPerfil(p)}>
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          <section aria-labelledby="ps-mao" className={bloco}>
            <h3 id="ps-mao" className={titulo}>1. Quem executa</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              {moeda("salario", "Salário (R$/mês)")}
              {numero("encargos", "Encargos e provisões (%)", "INSS, FGTS, 13º, férias e rescisão.")}
              {moeda("beneficios", "Benefícios (R$/mês)", "Vale, saúde, uniforme, ferramentas.")}
              {numero("horasMes", "Jornada (h/mês)")}
              {numero("eficiencia", "Tempo faturável (%)", "Parte da jornada realmente vendida.")}
            </div>
          </section>

          <section aria-labelledby="ps-estrutura" className={bloco}>
            <h3 id="ps-estrutura" className={titulo}>2. Estrutura da empresa</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {moeda("custosFixos", "Despesas fixas (R$/mês)", "Aluguel, administrativo, sistemas — sem o salário de quem executa.")}
              {numero("pessoas", "Pessoas que executam serviços", "Dividem a estrutura pelas horas faturáveis de todas.")}
            </div>
            <div className="space-y-1.5">
              <Button type="button" variant="outline" className="h-10 w-full sm:w-auto" disabled={!!meses && fin.isFetching}
                onClick={() => { setFolhaMedia(null); if (meses) void fin.refetch(); else setMeses(mesesFechados(new Date())); }}>
                {meses && fin.isFetching ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Landmark className="size-4" aria-hidden="true" />}
                Buscar média do Financeiro
              </Button>
              <div aria-live="polite" className="text-xs">
                {erroFin && <p className="text-destructive">Não foi possível consultar o Financeiro: {erroFin}</p>}
                {folhaMedia && (
                  <p className="text-muted-foreground">
                    Média das despesas fixas pagas em {folhaMedia.meses} mês(es) fechado(s), sem a folha.
                    {folhaMedia.folha > 0 && <> A folha ({formatBRL(folhaMedia.folha)}/mês) ficou de fora para não contar duas vezes quem executa: some aqui só a parte administrativa.</>}
                  </p>
                )}
              </div>
            </div>
          </section>

          <section aria-labelledby="ps-servico" className={bloco}>
            <h3 id="ps-servico" className={titulo}>3. Este serviço</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {numero("horas", "Horas do serviço", "Por execução; em contrato mensal, as horas do mês.")}
              {moeda("extras", "Deslocamento, insumos e terceiros (R$)")}
            </div>
          </section>

          <section aria-labelledby="ps-venda" className={bloco}>
            <h3 id="ps-venda" className={titulo}>4. Sobre o preço de venda</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {numero("imposto", "Imposto (%)")}
              {numero("comissao", "Comissão (%)")}
              {numero("taxa", "Taxa bancária (%)")}
              {numero("inadimplencia", "Inadimplência (%)")}
              {numero("margem", "Margem de lucro (%)")}
            </div>
          </section>

          <section aria-labelledby="ps-resultado" aria-live="polite" className="space-y-3 rounded-md border border-primary/40 bg-primary/5 p-3">
            <h3 id="ps-resultado" className={titulo}>Resultado</h3>
            {!r ? (
              <p className="text-muted-foreground text-sm">Informe o salário, a jornada, o tempo faturável e as horas do serviço para calcular.</p>
            ) : (
              <>
                <dl className="space-y-1.5">
                  {linha(`Mão de obra (${formatBRL(r.custoHora)}/h)`, formatBRL(r.maoDeObra))}
                  {linha(`Estrutura rateada (${formatBRL(r.rateioHora)}/h)`, formatBRL(r.rateio))}
                  {linha("Despesas do serviço", formatBRL(r.extras))}
                  {linha("Custo total", formatBRL(r.custoTotal), true)}
                </dl>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-md border bg-background p-3">
                    <p className="text-muted-foreground text-xs">Preço mínimo (sem lucro)</p>
                    <p className="text-lg font-semibold tabular-nums">{r.precoMinimo === null ? "—" : formatBRL(r.precoMinimo)}</p>
                    <p className="text-muted-foreground text-xs">Abaixo disso o serviço dá prejuízo.</p>
                  </div>
                  <div className="rounded-md border bg-background p-3">
                    <p className="text-muted-foreground text-xs">Preço ideal (margem de {pct(n(v.margem))})</p>
                    <p className="text-lg font-semibold tabular-nums">{r.precoIdeal === null ? "—" : formatBRL(r.precoIdeal)}</p>
                    <p className="text-muted-foreground text-xs">{r.lucroIdeal === null ? " " : `Lucro de ${formatBRL(r.lucroIdeal)} por venda.`}</p>
                  </div>
                </div>
                {(r.precoMinimo === null || r.precoIdeal === null) && (
                  <p role="alert" className="text-destructive text-sm">Imposto, comissão, taxa, inadimplência e margem precisam somar menos de 100%.</p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  {moeda("mercado", "Preço que o mercado paga (opcional)")}
                  <div className="flex flex-col justify-end text-sm">
                    {margemMercado !== null && (
                      <p className={margemMercado < 0 ? "text-destructive font-medium" : "font-medium"}>
                        {margemMercado < 0 ? `Prejuízo de ${pct(Math.abs(margemMercado))} neste preço.` : `Margem de lucro de ${pct(margemMercado)} neste preço.`}
                      </p>
                    )}
                  </div>
                </div>
                {r.precoIdeal !== null && r.margemCadastroPct !== n(v.margem) && (
                  <p className="text-muted-foreground text-xs">Ao usar o preço ideal, a margem do cadastro ficará em {pct(r.margemCadastroPct)}: ela soma comissão, taxa bancária e inadimplência, que o cadastro não separa.</p>
                )}
              </>
            )}
          </section>
        </div>

        <div className="grid shrink-0 gap-2 border-t p-4 sm:flex sm:justify-end">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" variant="outline" disabled={!r} onClick={() => { if (r) { onAplicar({ custo: r.custoTotal }); onOpenChange(false); } }}>Usar só o custo</Button>
          <Button type="button" disabled={!r || r.precoIdeal === null}
            onClick={() => { if (r && r.precoIdeal !== null) { onAplicar({ custo: r.custoTotal, venda: r.precoIdeal, margem: r.margemCadastroPct, imposto: n(v.imposto) }); onOpenChange(false); } }}>
            Usar custo e preço ideal
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
