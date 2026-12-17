import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputMoeda } from "@/components/ui/input-moeda";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { CampoData } from "@/components/condominios/CampoData";
import { formatBRL } from "@/lib/orcamentos";
import { erroLegado, somaLegado, type CentralContratos, type LinhaLegado } from "@/lib/contratos-central";
import type { Contratacao } from "@/lib/rescisao";

const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(fn, args);
const AVISOS = [{ value: "30", label: "30 dias" }, { value: "60", label: "60 dias" }, { value: "90", label: "90 dias" }];

/** Contrato anterior ao sistema: datas e condições + os serviços recorrentes; a mensalidade é a soma deles. */
export function ContratoLegadoForm({ contrato, central, clienteId, readOnly, onSalvo, onCancelar }: {
  contrato: Contratacao | null; central: CentralContratos; clienteId: string; readOnly?: boolean | undefined;
  onSalvo: () => void; onCancelar?: (() => void) | undefined;
}) {
  const ini = () => ({
    numero: String(contrato?.numero ?? ""), inicio: String(contrato?.inicio ?? "").slice(0, 10),
    vigencia_meses: contrato?.vigencia_meses ? String(contrato.vigencia_meses) : "", taxa_ativacao: String(contrato?.taxa_ativacao ?? 0),
    aviso_dias: String(contrato?.aviso_dias ?? 30),
  });
  const linhasIni = (): LinhaLegado[] => (central.itens["legado"] ?? []).filter((i) => i.item_id).map((i) => ({ item_id: String(i.item_id), valor: String(i.valor) }));
  const [f, setF] = useState(ini);
  const [linhas, setLinhas] = useState<LinhaLegado[]>(linhasIni);
  const [erro, setErro] = useState("");
  // Só recarrega o formulário quando os dados salvos mudam; uma nova leitura igual (ex.: após anexar o PDF) preserva o que foi digitado.
  const salvo = JSON.stringify([contrato?.numero, contrato?.inicio, contrato?.vigencia_meses, contrato?.taxa_ativacao, contrato?.aviso_dias, central.itens["legado"] ?? []]);
  useEffect(() => { setF(ini()); setLinhas(linhasIni()); setErro(""); }, [salvo]); // eslint-disable-line react-hooks/exhaustive-deps
  const up = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  const total = somaLegado(linhas);
  // Mensalidade gravada antes dos serviços existirem: avisa que ela passa a ser a soma.
  const antiga = Number(contrato?.mensalidade ?? 0);
  const opcoes = useMemo(() => central.catalogo.map((s) => ({ value: s.id, label: s.descricao }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR")), [central.catalogo]);
  const livres = (atual: string) => opcoes.filter((o) => o.value === atual || !linhas.some((l) => l.item_id === o.value));
  const mudar = (i: number, p: Partial<LinhaLegado>) => setLinhas(linhas.map((l, n) => (n === i ? { ...l, ...p } : l)));
  const escolher = (i: number, id: string) => {
    const atual = linhas[i];
    const sugerido = central.catalogo.find((s) => s.id === id)?.valor ?? 0;
    mudar(i, { item_id: id, ...(atual && Number(atual.valor) > 0 ? {} : { valor: String(sugerido) }) });
  };

  const salvar = useMutation({
    mutationFn: async () => {
      const { error } = await rpc("fn_contrato_legado_salvar", { p_cliente_id: clienteId, p_dados: f, p_itens: linhas.map((l) => ({ item_id: l.item_id, valor: Number(l.valor) })), p_empresa_id: central.empresa_id });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast.success("Contrato salvo. Os serviços já contam no Painel da Carteira."); onSalvo(); },
    onError: (e: Error) => { setErro(e.message); toast.error(e.message); },
  });
  const enviar = () => { const e = erroLegado(linhas, f.inicio); setErro(e ?? ""); if (!e) salvar.mutate(); };

  return (
    <section className="min-w-0 space-y-4 rounded-lg border border-border p-3 sm:p-4" aria-label="Contrato anterior ao sistema">
      <div>
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{contrato ? "Contrato anterior ao sistema" : "Novo contrato anterior ao sistema"}</h3>
        <p className="mt-1 text-xs text-muted-foreground">Use para contrato mensal assinado fora do sistema. Não gera cobranças: as contas a receber já lançadas continuam como estão. Vendas de produtos ou serviços pontuais não entram aqui.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="cl-num">Número do contrato</Label><Input id="cl-num" value={f.numero} disabled={readOnly} onChange={(e) => up("numero", e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="cl-ini">Início do contrato</Label><CampoData id="cl-ini" value={f.inicio} disabled={!!readOnly} inicio={2000} onChange={(v) => up("inicio", v)} /></div>
        <div className="space-y-1.5"><Label htmlFor="cl-vig">Vigência (meses)</Label><Input id="cl-vig" inputMode="numeric" placeholder="Vazio = indeterminado" value={f.vigencia_meses} disabled={readOnly} onChange={(e) => up("vigencia_meses", e.target.value.replace(/\D/g, ""))} /></div>
        <div className="space-y-1.5"><Label htmlFor="cl-taxa">Taxa de ativação</Label><InputMoeda id="cl-taxa" value={f.taxa_ativacao} disabled={readOnly} onChange={(v) => up("taxa_ativacao", v)} /></div>
        <div className="space-y-1.5"><Label htmlFor="cl-aviso">Aviso prévio</Label><SearchSelect id="cl-aviso" value={f.aviso_dias} options={AVISOS} allowClear={false} disabled={readOnly} onChange={(v) => up("aviso_dias", v || "30")} /></div>
      </div>

      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-medium">Serviços recorrentes do contrato</legend>
        {opcoes.length === 0 && <p role="status" className="text-sm text-muted-foreground">Nenhum serviço recorrente ativo no cadastro de Produtos e Serviços desta empresa.</p>}
        {linhas.length === 0 && opcoes.length > 0 && <p className="text-sm text-muted-foreground">Inclua cada serviço contratado (por exemplo, o plano e os adicionais) com o valor mensal.</p>}
        <ul className="space-y-2">
          {linhas.map((l, i) => (
            <li key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-md border border-border p-2 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
              <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                <Label htmlFor={`cl-item-${i}`} className="text-xs">Serviço {i + 1}</Label>
                <SearchSelect id={`cl-item-${i}`} value={l.item_id} options={livres(l.item_id)} placeholder="Selecione o serviço" disabled={readOnly} onChange={(v) => escolher(i, v)} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor={`cl-valor-${i}`} className="text-xs">Valor mensal</Label>
                <InputMoeda id={`cl-valor-${i}`} value={l.valor} disabled={readOnly} onChange={(v) => mudar(i, { valor: v })} />
              </div>
              <Button type="button" variant="ghost" size="icon" className="size-9 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={readOnly}
                aria-label={`Remover o serviço ${i + 1}`} onClick={() => setLinhas(linhas.filter((_, n) => n !== i))}><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 sm:flex sm:items-center sm:justify-between">
          <Button type="button" variant="outline" size="sm" disabled={readOnly || opcoes.length === 0 || linhas.length >= opcoes.length}
            onClick={() => setLinhas([...linhas, { item_id: "", valor: "0" }])}><Plus className="mr-2 size-4" aria-hidden /> Adicionar serviço</Button>
          <p className="text-sm" aria-live="polite">Mensalidade (soma dos serviços): <b className="tabular-nums">{formatBRL(total)}</b></p>
        </div>
        {antiga > 0 && linhas.length > 0 && Math.abs(antiga - total) >= 0.01 && (
          <p className="text-xs text-muted-foreground">A mensalidade gravada hoje é {formatBRL(antiga)}; ao salvar, passa a ser a soma dos serviços.</p>
        )}
      </fieldset>

      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <div className="grid gap-2 sm:flex sm:justify-end">
        {onCancelar && <Button type="button" variant="outline" disabled={salvar.isPending} onClick={onCancelar}>Cancelar</Button>}
        <Button type="button" disabled={readOnly || salvar.isPending} onClick={enviar}>
          {salvar.isPending ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden /> : <Save className="mr-2 size-4" aria-hidden />} Salvar contrato
        </Button>
      </div>
    </section>
  );
}
