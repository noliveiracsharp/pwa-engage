import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { sugerirFiscalItem } from "@/lib/itens-fiscal-ia.functions";
import {
  CAMPOS_IA,
  ROTULOS_IA,
  mudancasFiscais,
  contextoFiscalSchema,
  type DadosIA,
  type SugestaoIA,
} from "@/lib/itens-fiscal-ia";
import type { Row } from "@/lib/row";
import type { z } from "zod";
type Revisao = { item: Row; sugestao?: SugestaoIA; erro?: string; selecionado: boolean };
export function FiscalIaDialog({
  open,
  onOpenChange,
  itens,
  onApply,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  itens: Row[];
  onApply?: (campos: DadosIA, preservar: boolean) => void;
}) {
  const { empresa, usuario } = useAuth();
  const empresaId = String(empresa?.["id"] ?? usuario?.["empresa_id"] ?? "");
  const qc = useQueryClient();
  const sugerir = useServerFn(sugerirFiscalItem);
  const [preservar, setPreservar] = useState(true);
  const [contexto, setContexto] = useState<z.infer<typeof contextoFiscalSchema>>({
    regime: "nao_informado",
    operacao: "nao_informada",
  });
  const [revisoes, setRevisoes] = useState<Revisao[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [progresso, setProgresso] = useState("");
  const lock = useRef(false);
  const geracao = useRef(0);
  useEffect(() => {
    geracao.current++;
    setRevisoes([]);
    setPreservar(true);
  }, [open, empresaId]);
  const gerar = async () => {
    if (lock.current) return;
    lock.current = true;
    setOcupado(true);
    setRevisoes([]);
    const g = geracao.current;
    const lista: Revisao[] = [];
    try {
      for (const [i, item] of itens.entries()) {
        setProgresso(`Analisando ${i + 1} de ${itens.length}…`);
        const r = await sugerir({
          data: {
            empresaId,
            item: {
              descricao: String(item["descricao"] ?? ""),
              modelo: String(item["modelo"] ?? ""),
              marca: String(item["marca"] ?? ""),
              categoria: String(item["categoria"] ?? ""),
              tipo: String(item["tipo"] ?? "Produto"),
              especificacao: String(item["especificacao"] ?? "").slice(0, 3000),
            },
            contexto,
          },
        });
        if (g !== geracao.current) break;
        lista.push({
          item,
          ...(r.sugestao ? { sugestao: r.sugestao } : {}),
          ...(r.erro ? { erro: r.erro } : {}),
          selecionado: !!r.sugestao,
        });
        setRevisoes([...lista]);
        // Uma falha interrompe o lote: nunca repetir chamada incerta ou esgotar créditos em sequência.
        if (r.erro) break;
      }
    } catch {
      toast.error(
        "Não foi possível concluir a análise. Revise os resultados já recebidos; nada foi salvo.",
      );
    } finally {
      lock.current = false;
      setOcupado(false);
      setProgresso("");
    }
  };
  const total = revisoes.filter(
    (r) =>
      r.selecionado &&
      r.sugestao &&
      Object.keys(mudancasFiscais(r.item, r.sugestao.campos, preservar)).length,
  ).length;
  const aplicar = async () => {
    if (lock.current) return;
    if (onApply) {
      const r = revisoes[0];
      if (r?.sugestao && r.selecionado) {
        onApply(r.sugestao.campos, preservar);
        onOpenChange(false);
      }
      return;
    }
    lock.current = true;
    setOcupado(true);
    let feitos = 0;
    try {
      for (let i = 0; i < revisoes.length; i++) {
        const r = revisoes[i]!;
        if (!r.selecionado || !r.sugestao) continue;
        const campos = mudancasFiscais(r.item, r.sugestao.campos, preservar);
        if (!Object.keys(campos).length) continue;
        setProgresso(`Salvando ${i + 1} de ${revisoes.length}…`);
        const { data, error } = await supabase.rpc(
          "fn_item_fiscal_ia_salvar" as never,
          {
            p_empresa: empresaId,
            p_item: r.item["id"],
            p_campos: campos,
            p_preservar: preservar,
          } as never,
        );
        if (error)
          throw new Error(
            "Não foi possível salvar este item. Confira permissões e a instalação do script fiscal de IA.",
          );
        const salvo = (data ?? {}) as DadosIA;
        if (Object.keys(salvo).length) feitos++;
        setRevisoes((rs) =>
          rs.map((x, j) =>
            j === i ? { ...x, item: { ...x.item, ...salvo }, selecionado: false } : x,
          ),
        );
      }
      toast.success(
        `${feitos} item(ns) atualizado(s). Campos preservados ou sem mudança não foram alterados.`,
      );
    } catch (e) {
      toast.error(
        `${e instanceof Error ? e.message : "Falha ao salvar."} ${feitos} item(ns) já foram atualizados; os demais permanecem na revisão.`,
      );
    } finally {
      await qc.invalidateQueries({ queryKey: ["table", "itens"] });
      lock.current = false;
      setOcupado(false);
      setProgresso("");
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!ocupado) onOpenChange(v);
      }}
    >
      <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-1rem)] max-w-3xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>Preencher dados fiscais com IA</DialogTitle>
          <DialogDescription>
            Revise as sugestões antes de aplicar. A IA pode errar e não substitui o contador. A
            análise usa créditos de IA e envia a identificação técnica dos itens à IA da plataforma.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
          <div className="flex items-center justify-between gap-3 rounded-md border p-3">
            <Label htmlFor="ia-preservar">Não mexer nos campos já preenchidos</Label>
            <Switch
              id="ia-preservar"
              checked={preservar}
              onCheckedChange={setPreservar}
              disabled={ocupado}
            />
          </div>
          {!preservar && (
            <p role="alert" className="text-destructive text-sm">
              Você autorizou substituir os campos selecionados. Revise cada código antes de aplicar.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="ia-regime">Regime tributário para esta análise</Label>
              <SearchSelect
                id="ia-regime"
                allowClear={false}
                value={contexto.regime}
                options={[
                  { value: "nao_informado", label: "Não informado" },
                  { value: "simples", label: "Simples Nacional" },
                  { value: "normal", label: "Regime normal" },
                ]}
                onChange={(v) => {
                  setContexto((c) => ({
                    ...c,
                    regime: contextoFiscalSchema.shape.regime.parse(v),
                  }));
                  setRevisoes([]);
                }}
                disabled={ocupado}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ia-operacao">Operação de saída para esta análise</Label>
              <SearchSelect
                id="ia-operacao"
                allowClear={false}
                value={contexto.operacao}
                options={[
                  { value: "nao_informada", label: "Não informada" },
                  { value: "revenda_interna", label: "Revenda dentro do estado" },
                  { value: "revenda_interestadual", label: "Revenda para outro estado" },
                  { value: "producao_interna", label: "Produção própria dentro do estado" },
                  { value: "producao_interestadual", label: "Produção própria para outro estado" },
                ]}
                onChange={(v) => {
                  setContexto((c) => ({
                    ...c,
                    operacao: contextoFiscalSchema.shape.operacao.parse(v),
                  }));
                  setRevisoes([]);
                }}
                disabled={ocupado}
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            Sem regime ou operação, os respectivos códigos não são sugeridos. Origem exige
            comprovação da aquisição e não é inferida pela marca. Para serviços, apenas LC 116. CEST
            não é obrigatório para todos os produtos.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void gerar()}
            disabled={ocupado || !empresaId || !itens.length || itens.length > 30}
          >
            {ocupado ? "Processando…" : "Gerar sugestões"}
          </Button>
          {itens.length > 30 && (
            <p
              role="alert"
              className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border p-3 text-sm"
            >
              Você selecionou {itens.length} itens e o limite é de 30 por análise. Feche esta
              janela, deixe até 30 itens marcados e abra a ação novamente.
            </p>
          )}
          {progresso && (
            <p role="status" className="text-sm">
              {progresso}
            </p>
          )}
          {revisoes.map((r, i) => (
            <section key={i} className="space-y-3 rounded-md border p-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor={`ia-item-${i}`} className="min-w-0 break-words">
                  {String(r.item["codigo"] ?? "")} — {String(r.item["descricao"] ?? "")}
                </Label>
                <Switch
                  id={`ia-item-${i}`}
                  checked={r.selecionado}
                  disabled={ocupado || !r.sugestao}
                  onCheckedChange={(v) =>
                    setRevisoes((rs) => rs.map((x, j) => (j === i ? { ...x, selecionado: v } : x)))
                  }
                />
              </div>
              {r.erro && (
                <p role="alert" className="text-destructive text-sm">
                  {r.erro}
                </p>
              )}
              {r.sugestao && (
                <>
                  <p className="text-sm whitespace-pre-wrap break-words">
                    {r.sugestao.justificativa}
                  </p>
                  {r.sugestao.avisoNcm && (
                    <p className="text-muted-foreground text-xs">{r.sugestao.avisoNcm}</p>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {CAMPOS_IA.filter((k) => r.sugestao?.campos[k]).map((k) => {
                      const protegido = preservar && !!String(r.item[k] ?? "").trim();
                      return (
                        <div key={k} className="space-y-1">
                          <Label htmlFor={`ia-${i}-${k}`}>
                            {ROTULOS_IA[k]} {protegido ? "· preservado" : "· sugestão"}
                          </Label>
                          <p className="text-muted-foreground text-xs">
                            Atual: {String(r.item[k] ?? "") || "não preenchido"}
                          </p>
                          <Input
                            id={`ia-${i}-${k}`}
                            value={protegido ? String(r.item[k]) : (r.sugestao?.campos[k] ?? "")}
                            disabled={ocupado || protegido}
                            onChange={(e) =>
                              setRevisoes((rs) =>
                                rs.map((x, j) =>
                                  j === i && x.sugestao
                                    ? {
                                        ...x,
                                        sugestao: {
                                          ...x.sugestao,
                                          campos: { ...x.sugestao.campos, [k]: e.target.value },
                                        },
                                      }
                                    : x,
                                ),
                              )
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                  {!Object.keys(mudancasFiscais(r.item, r.sugestao.campos, preservar)).length && (
                    <p className="text-muted-foreground text-sm">
                      Nenhuma alteração aplicável. Os campos preenchidos permanecem intactos.
                    </p>
                  )}
                </>
              )}
            </section>
          ))}
        </div>
        <DialogFooter className="shrink-0 border-t pt-3">
          <Button variant="outline" disabled={ocupado} onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button disabled={ocupado || !total} onClick={() => void aplicar()}>
            {onApply ? "Aplicar na ficha" : `Salvar ${total} item(ns)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
