import { useEffect, useMemo, useState } from "react";
import { Crown } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { PhoneInput } from "@/components/data-table/PhoneInput";
import { supabase } from "@/integrations/supabase/client";
import { rowId, useTableRows } from "@/lib/crud";
import { pick } from "@/lib/row";
import { ALERTA_MANDATO_PADRAO, MODALIDADES_SINDICO, normalizarSindicatura, situacaoMandato, validarSindicatura } from "@/lib/cond-sindicatura";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Row } from "@/lib/row";
import { CampoData } from "./CampoData";
import { s, useCondRows } from "./cond-data";

const CAMPOS = ["modalidade", "usuario_id", "empresa_id", "cond_unidade_id", "sindico_nome", "sindico_email", "sindico_celular", "inicio", "fim", "alerta_dias"] as const;
const alfa = <T extends { label: string }>(l: T[]) => [...l].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

type Props = { condominioId: string; podeEditar: boolean; open: boolean; onOpenChange: (v: boolean) => void; membro?: Row | null };

/** Painel lateral do mandato de referência: morador (unidade) ou profissional (empresa PJ). */
export function SindicaturaSecao({ condominioId, podeEditar, open, onOpenChange, membro }: Props) {
  const qc = useQueryClient();
  const { data: linhas = [], error } = useCondRows("cond_sindicatura", "condominio_id", condominioId);
  const { data: unidades = [] } = useCondRows("cond_unidades", "condominio_id", condominioId);
  const { data: blocos = [] } = useCondRows("cond_blocos", "condominio_id", condominioId);
  const { data: parceiros = [] } = useTableRows("parceiros");
  const atual = linhas[0];
  const [v, setV] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  // Clicar em um membro que ainda não é a referência pré-preenche o formulário com ele.
  const outroMembro = !!membro && membro["mandato"] !== true && membro["origem"] !== "sindicatura" && !!membro["cond_unidade_id"];
  useEffect(() => {
    if (!open) return;
    const base: Record<string, string> = Object.fromEntries(CAMPOS.map((c) => [c, atual?.[c] == null ? "" : String(atual[c])]));
    if (outroMembro && membro) {
      Object.assign(base, { modalidade: "morador", empresa_id: "", cond_unidade_id: s(membro["cond_unidade_id"]), usuario_id: s(membro["usuario_id"]),
        sindico_nome: s(membro["nome"]), sindico_email: s(membro["email"]), sindico_celular: s(membro["celular"]), inicio: "", fim: "" });
    }
    setV(base);
  }, [atual, condominioId, open, outroMembro, membro]);

  const empresas = useMemo(() => {
    const todas = parceiros.filter((p) => String(rowId(p)) !== condominioId).map((p) => ({
      value: String(rowId(p)),
      label: String(pick<string>(p, ["titulo", "nome_fantasia", "nome", "razao_social"], "—")),
    }));
    return alfa(todas);
  }, [parceiros, condominioId]);
  const unidadeOpts = useMemo(() => alfa(unidades.map((u) => ({
    value: s(u["id"]),
    label: `${s(blocos.find((b) => s(b["id"]) === s(u["cond_bloco_id"]))?.["nome"])} — ${s(u["numero"])}`,
  }))), [unidades, blocos]);

  const unidadeSel = v["modalidade"] === "morador" ? v["cond_unidade_id"] ?? "" : "";
  const { data: vincUnidade = [] } = useCondRows("cond_unidades_vinculos", "cond_unidade_id", unidadeSel || undefined);
  const ativosUnidade = vincUnidade.filter((x) => x["arquivado"] !== true && x["status"] !== false && s(x["status_conexao"]) !== "bloqueado");
  const idsPessoas = ativosUnidade.map((x) => s(x["usuario_id"])).filter(Boolean);
  const { data: pessoas = [] } = useQuery({
    queryKey: ["cond", "sindicatura-pessoas", idsPessoas.join(",")],
    enabled: idsPessoas.length > 0,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("cond_unidade_pessoas", { p_unidade: unidadeSel });
      if (error) throw new Error(error.message);
      return ((data ?? []) as Record<string, unknown>[]).filter((p) => idsPessoas.includes(s(p["usuario_id"]))).map((p): Record<string, unknown> => ({ ...p, id: p["usuario_id"] }));
    },
  });
  const moradorOpts = useMemo(() => alfa(pessoas.map((p) => {
    const vi = vincUnidade.find((x) => s(x["usuario_id"]) === s(p["id"]));
    const cargo = s(vi?.["funcao_condominio"]) === "sindico" ? " · Síndico" : "";
    return { value: s(p["id"]), label: `${s(p["nome"]) || s(p["email"])}${cargo}` };
  })), [pessoas, vincUnidade]);
  const escolherMorador = (id: string) => {
    const p = pessoas.find((x) => s(x["id"]) === id);
    setV((o) => ({ ...o, usuario_id: id, sindico_nome: s(p?.["nome"]), sindico_email: s(p?.["email"]), sindico_celular: s(p?.["celular"]) }));
  };
  // Já existe alguém com cargo de Síndico na unidade? Pré-seleciona.
  useEffect(() => {
    if (!unidadeSel || v["usuario_id"] && pessoas.some((p) => s(p["id"]) === v["usuario_id"])) return;
    const sind = vincUnidade.find((x) => s(x["funcao_condominio"]) === "sindico");
    if (sind && pessoas.some((p) => s(p["id"]) === s(sind["usuario_id"]))) escolherMorador(s(sind["usuario_id"]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unidadeSel, pessoas, vincUnidade]);

  const set = (k: string, x: string) => setV((o) => ({ ...normalizarSindicatura({ ...o, [k]: x }) } as Record<string, string>));
  const mand = situacaoMandato(v["fim"], new Date().toISOString().slice(0, 10), v["alerta_dias"] ? Number(v["alerta_dias"]) : null);

  async function salvar() {
    const erro = validarSindicatura(v);
    if (erro) { toast.error(erro); return; }
    setSalvando(true);
    try {
      const valores = Object.fromEntries(CAMPOS.map((c) => [c, v[c]?.trim() || null]));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: e } = await (supabase as any).rpc("cond_sindicatura_salvar_mandato", { p_condominio: condominioId, p_valores: valores });
      if (e) throw new Error(/PGRST202|42883/.test(e.code ?? "") ? "Execute o script de gestão unificada dos condomínios antes de salvar." : e.message);
      await Promise.all([qc.invalidateQueries({ queryKey: ["cond", "cond_unidades_vinculos"] }), qc.invalidateQueries({ queryKey: ["cond", "cond_sindicatura"] }), qc.invalidateQueries({ queryKey: ["ambientes"] })]);
      toast.success("Mandato salvo. Os demais síndicos foram preservados.");
      onOpenChange(false);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível salvar o mandato."); }
    finally { setSalvando(false); }
  }

  const tabelaFaltando = error && /relation|schema cache/i.test(String((error as { message?: string }).message));

  return (
    <Sheet open={open} onOpenChange={(x) => { if (!salvando) onOpenChange(x); }}>
    <SheetContent className="z-[90] flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-none lg:w-[60vw]">
    <SheetHeader className="border-b p-4 text-left">
      <SheetTitle className="flex items-center gap-2"><Crown className="size-4 text-primary" /> {outroMembro ? s(membro?.["nome"]) : "Mandato de referência"}</SheetTitle>
      <SheetDescription>Mandato, contatos e aviso de vencimento usados em atas, contratos e no Painel do condomínio.</SheetDescription>
    </SheetHeader>
    <section className="flex-1 space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        {mand?.situacao === "vencido" && <Badge variant="destructive">Mandato vencido</Badge>}
        {mand?.situacao === "alerta" && <Badge variant="outline" className="border-warning/60 bg-warning/15">Mandato vence em {mand.dias} dia(s)</Badge>}
      </div>
      {tabelaFaltando && <p className="text-sm text-destructive">Rode o script atendeai-condominios-sindicatura.sql no banco para habilitar esta seção.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <p className="mb-3 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">{outroMembro
            ? <>Ao salvar, <b>{s(membro?.["nome"])}</b> passa a ser o mandato de referência{atual ? <> no lugar de <b>{s(atual["sindico_nome"])}</b></> : null}. Ninguém perde o cargo de síndico; muda apenas quem aparece como referência.</>
            : "Este é o mandato de referência. Os demais síndicos continuam na lista e não são retirados ao salvar."}</p>
          <Label className="mb-1.5 block">Modalidade do síndico</Label>
          <SearchSelect value={v["modalidade"] ?? ""} disabled={!podeEditar} placeholder="Selecione" options={alfa([...MODALIDADES_SINDICO])} onChange={(x) => set("modalidade", x)} />
        </div>
        {v["modalidade"] === "profissional" && (
          <div className="min-w-0 sm:col-span-2">
            <Label className="mb-1.5 block">Empresa de sindicatura profissional</Label>
            <SearchSelect value={v["empresa_id"] ?? ""} disabled={!podeEditar} allowClear placeholder="Selecione o parceiro (PJ)" options={empresas} onChange={(x) => set("empresa_id", x)} />
            <p className="mt-1 text-xs text-muted-foreground">Cadastre a empresa em Parceiros. Na ficha dela, a aba Condomínios mostra toda a carteira.</p>
          </div>
        )}
        {v["modalidade"] === "morador" && (
          <div className="min-w-0 sm:col-span-2">
            <Label className="mb-1.5 block">Unidade do síndico</Label>
            <SearchSelect value={v["cond_unidade_id"] ?? ""} disabled={!podeEditar} allowClear placeholder="Selecione a unidade" options={unidadeOpts} onChange={(x) => setV((o) => ({ ...o, cond_unidade_id: x, usuario_id: "", sindico_nome: "", sindico_email: "", sindico_celular: "" }))} />
          </div>
        )}
        {v["modalidade"] === "morador" && unidadeSel && (
          <div className="min-w-0 sm:col-span-2">
            <Label className="mb-1.5 block">Morador da unidade</Label>
            <SearchSelect value={v["usuario_id"] ?? ""} disabled={!podeEditar} placeholder={moradorOpts.length ? "Selecione quem é o síndico" : "Nenhum morador cadastrado nesta unidade"} options={moradorOpts} onChange={escolherMorador} />
            <p className="mt-1 text-xs text-muted-foreground">Nome, e-mail e celular vêm do cadastro do morador. Ao salvar, ele passa a ter a função Síndico.</p>
          </div>
        )}
        {v["modalidade"] && (
          <>
            <div className="min-w-0">
              <Label className="mb-1.5 block">{v["modalidade"] === "profissional" ? "Síndico responsável (preposto)" : "Nome do síndico"}</Label>
              <Input value={v["sindico_nome"] ?? ""} disabled={!podeEditar} onChange={(e) => set("sindico_nome", e.target.value)} />
            </div>
            <div className="min-w-0">
              <Label className="mb-1.5 block">E-mail</Label>
              <Input type="email" value={v["sindico_email"] ?? ""} disabled={!podeEditar} onChange={(e) => set("sindico_email", e.target.value)} />
            </div>
            <div className="min-w-0 sm:col-span-2">
              <Label className="mb-1.5 block">Celular</Label>
              {podeEditar ? <PhoneInput value={v["sindico_celular"] ?? ""} onChange={(x: string) => set("sindico_celular", x)} /> : <Input value={v["sindico_celular"] ?? ""} disabled />}
            </div>
            <div className="min-w-0">
              <Label className="mb-1.5 block">Início do mandato</Label>
              <CampoData key={`i-${s(atual?.["id"])}`} value={v["inicio"] ?? ""} disabled={!podeEditar} onChange={(x: string) => set("inicio", x)} />
            </div>
            <div className="min-w-0">
              <Label className="mb-1.5 block">Fim do mandato</Label>
              <CampoData key={`f-${s(atual?.["id"])}`} value={v["fim"] ?? ""} disabled={!podeEditar} onChange={(x: string) => set("fim", x)} />
            </div>
            <div className="min-w-0 sm:col-span-2">
              <Label htmlFor="alerta-dias" className="mb-1.5 block">Avisar o fim do mandato com quantos dias de antecedência?</Label>
              <Input id="alerta-dias" type="number" min={0} max={365} className="w-40" placeholder={String(ALERTA_MANDATO_PADRAO)} value={v["alerta_dias"] ?? ""} disabled={!podeEditar} onChange={(e) => set("alerta_dias", e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">Em branco usa {ALERTA_MANDATO_PADRAO} dias. O aviso aparece no Painel do condomínio e aqui na Sindicatura.</p>
            </div>
          </>
        )}
      </div>
    </section>
    <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-background p-4">
      <Button variant="outline" onClick={() => onOpenChange(false)} disabled={salvando}>{podeEditar ? "Cancelar" : "Fechar"}</Button>
      {podeEditar && <Button onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>}
    </div>
    </SheetContent>
    </Sheet>
  );
}
