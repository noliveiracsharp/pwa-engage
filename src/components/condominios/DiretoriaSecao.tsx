import { useMemo, useState } from "react";
import { Crown, Pencil, Plus, Trash2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { situacaoMandato } from "@/lib/cond-sindicatura";
import { SindicaturaSecao } from "./SindicaturaSecao";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { supabase } from "@/integrations/supabase/client";
import type { Row } from "@/lib/row";
import { FUNCOES_DIRETIVAS_UNIDADE } from "@/lib/cond-equipe";
import { AcaoIcone } from "./AcaoIcone";
import { useDiretoria } from "./diretoria-data";
import { s, useCondRows } from "./cond-data";

// Lista única do corpo diretivo; o mandato de referência é editado no painel lateral.
const FUNCOES = ["sindico", "subsindico", "gerente_predial", "conselheiro_consultivo", "conselheiro_fiscal"] as const;
const alfa = <T extends { label: string }>(l: T[]) => [...l].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

/**
 * Corpo diretivo indicado a partir das unidades: a função fica gravada no próprio
 * vínculo do morador, então a ficha da unidade e esta tela mostram sempre o mesmo dado.
 */
export function DiretoriaSecao({ condominioId, podeEditar }: { condominioId: string; podeEditar: boolean }) {
  const qc = useQueryClient();
  const { data: unidades = [] } = useCondRows("cond_unidades", "condominio_id", condominioId);
  const { data: blocos = [] } = useCondRows("cond_blocos", "condominio_id", condominioId);
  const unidadeIds = useMemo(() => unidades.map((u) => s(u["id"])).filter(Boolean), [unidades]);
  const rotuloUnidade = (id: string) => {
    const u = unidades.find((x) => s(x["id"]) === id);
    return u ? `${s(blocos.find((b) => s(b["id"]) === s(u["cond_bloco_id"]))?.["nome"])} — ${s(u["numero"])}` : "—";
  };
  const unidadeOpts = alfa(unidades.map((u) => ({ value: s(u["id"]), label: rotuloUnidade(s(u["id"])) })));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const { data: gestao = [], error: erroGestao, isLoading } = useDiretoria(condominioId);
  const membros = gestao.filter((r) => r["origem"] !== "equipe");

  const { data: sind = [] } = useCondRows("cond_sindicatura", "condominio_id", condominioId);
  const ref = sind[0];
  const mand = ref ? situacaoMandato(s(ref["fim"]) || undefined, new Date().toISOString().slice(0, 10), ref["alerta_dias"] != null ? Number(ref["alerta_dias"]) : null) : null;
  const [sheet, setSheet] = useState<{ membro: Row | null } | null>(null);
  const ehRef = (m: Row) => m["mandato"] === true || m["origem"] === "sindicatura";
  const fmt = (d: unknown) => { const x = s(d).slice(0, 10).split("-"); return x.length === 3 ? `${x[2]}/${x[1]}/${x[0]}` : ""; };
  const [funcao, setFuncao] = useState("");
  const [unidade, setUnidade] = useState("");
  const [pessoa, setPessoa] = useState("");
  const { data: vincUnidade = [] } = useCondRows("cond_unidades_vinculos", "cond_unidade_id", unidade || undefined);
  const { data: pessoas = [] } = useQuery({
    queryKey: ["cond", "diretoria-pessoas", unidade, vincUnidade.map((x) => s(x["usuario_id"])).join(",")],
    enabled: vincUnidade.length > 0 && !!unidade,
    queryFn: async () => {
      const { data } = await db.rpc("cond_unidade_pessoas", { p_unidade: unidade });
      return ((data ?? []) as Row[]).map((p): Row => ({ ...p, id: s(p["usuario_id"]) }));
    },
  });
  const pessoaOpts = alfa(pessoas.map((p) => ({ value: s(p["id"]), label: s(p["nome"]) || s(p["email"]) })));
  const funcaoOpts = alfa(FUNCOES.map((f) => ({ value: f, label: FUNCOES_DIRETIVAS_UNIDADE[f]!.label })));

  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["cond", "cond_unidades_vinculos"] });
    void qc.invalidateQueries({ queryKey: ["ambientes"] });
  };

  async function indicar() {
    if (!funcao || !unidade || !pessoa) { toast.error("Escolha a função, a unidade e o morador."); return; }
    const { error } = await db.rpc("cond_diretoria_indicar", { p_unidade: unidade, p_usuario: pessoa, p_funcao: funcao });
    if (error) { toast.error(error.message); return; }
    toast.success("Função gravada também no cadastro da unidade.");
    setFuncao(""); setUnidade(""); setPessoa("");
    recarregar();
  }

  async function remover(m: Row) {
    if (!(await confirmar({ title: `Retirar ${s(m["nome"])} do corpo diretivo?`, description: "A pessoa continua na unidade, apenas como condômina.", destructive: true, confirmText: "Retirar" }))) return;
    const { error } = await db.rpc("cond_diretoria_indicar", { p_unidade: m["cond_unidade_id"], p_usuario: m["usuario_id"], p_funcao: "condomino" });
    if (error) { toast.error(error.message); return; }
    toast.success("Removido do corpo diretivo.");
    recarregar();
  }

  const ordenados = [...membros].sort((a, b) => (FUNCOES_DIRETIVAS_UNIDADE[s(a["funcao_condominio"])]?.ordem ?? 9) - (FUNCOES_DIRETIVAS_UNIDADE[s(b["funcao_condominio"])]?.ordem ?? 9) || s(a["nome"]).localeCompare(s(b["nome"]), "pt-BR"));

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold"><Users className="size-4 text-primary" /> Síndicos e corpo diretivo</h2>
          <p className="text-xs text-muted-foreground">Clique em um membro para ver ou editar mandato, contatos e aviso de vencimento.</p>
        </div>
        {!ref && <Button size="sm" variant="outline" className="shrink-0" onClick={() => setSheet({ membro: null })}><Crown className="size-4" /> Definir mandato</Button>}
      </div>
      {erroGestao && <p role="alert" className="text-sm text-destructive">{erroGestao.message}</p>}
      {isLoading ? <p>Carregando diretoria…</p> : ordenados.length === 0 ? <p className="text-sm text-muted-foreground">Ninguém indicado ainda.</p> : (
        <ul className="divide-y rounded-md border">
          {ordenados.map((m) => (
            <li key={s(m["id"])} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
              <button type="button" className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setSheet({ membro: m })}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium">{s(m["nome"])}</span>
                  {ehRef(m) && <Badge variant="outline" className="gap-1 border-primary/40 text-primary"><Crown className="size-3" /> Referência</Badge>}
                  {ehRef(m) && mand?.situacao === "vencido" && <Badge variant="destructive">Mandato vencido</Badge>}
                  {ehRef(m) && mand?.situacao === "alerta" && <Badge variant="outline" className="border-warning/60 bg-warning/15">Vence em {mand.dias} dia(s)</Badge>}
                </div>
                <p className="truncate text-xs text-muted-foreground">{FUNCOES_DIRETIVAS_UNIDADE[s(m["funcao_condominio"])]?.label} · {s(m["unidade_label"]) || "Síndico profissional"}{m["status"] === false ? " · Inativo ou fora da vigência" : ""}
                </p>
                {ehRef(m) && ref && (fmt(ref["inicio"]) || fmt(ref["fim"])) && <p className="text-xs text-muted-foreground">Mandato: {fmt(ref["inicio"]) || "—"} até {fmt(ref["fim"]) || "—"}</p>}
                <p className="text-xs text-muted-foreground">{[m["email"], m["celular"]].filter(Boolean).join(" · ") || "Sem contato cadastrado"}</p>
              </button>
              <AcaoIcone titulo={podeEditar ? "Editar mandato e contatos" : "Ver detalhes"} onClick={() => setSheet({ membro: m })}><Pencil className="size-4" /></AcaoIcone>
              {podeEditar && !!m["vinculo_id"] && m["mandato"] !== true && <AcaoIcone titulo="Retirar do corpo diretivo" destrutivo onClick={() => remover(m)}><Trash2 className="size-4" /></AcaoIcone>}
            </li>
          ))}
        </ul>
      )}
      {podeEditar && (
        <div className="grid gap-3 border-t pt-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <div className="min-w-0"><Label className="mb-1.5 block">Função</Label><SearchSelect value={funcao} onChange={setFuncao} options={funcaoOpts} placeholder="Selecione" /></div>
          <div className="min-w-0"><Label className="mb-1.5 block">Unidade</Label><SearchSelect value={unidade} onChange={(x) => { setUnidade(x); setPessoa(""); }} options={unidadeOpts} placeholder="Selecione" /></div>
          <div className="min-w-0"><Label className="mb-1.5 block">Morador</Label><SearchSelect value={pessoa} onChange={setPessoa} options={pessoaOpts} disabled={!unidade} placeholder={unidade && !pessoaOpts.length ? "Nenhum morador" : "Selecione"} /></div>
          <Button onClick={indicar}><Plus className="size-4" /> Indicar</Button>
        </div>
      )}
      <SindicaturaSecao condominioId={condominioId} podeEditar={podeEditar} open={!!sheet} onOpenChange={(x) => { if (!x) setSheet(null); }} membro={sheet?.membro ?? null} />
    </section>
  );
}
