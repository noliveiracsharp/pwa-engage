import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import {
  DIAS_RELACIONAMENTO_MAX, DIAS_RELACIONAMENTO_MIN, MENSAGEM_ANIVERSARIO_PADRAO, MENSAGEM_MAX, MENSAGEM_RELACIONAMENTO_PADRAO,
  VARIAVEIS_MENSAGEM, type ReguaCrm,
} from "@/lib/crm-contatos";

const HORAS = Array.from({ length: 13 }, (_, i) => ({ value: String(i + 7), label: `${String(i + 7).padStart(2, "0")}:00` }));

/** Régua de disparos do CRM: textos e frequência padrão da empresa, usados quando o contato não tem texto próprio. */
export function CrmReguaDialog({ empresaId, regua, carregando, erro, onClose }: {
  empresaId: string | null; regua: ReguaCrm; carregando: boolean; erro: boolean; onClose: () => void;
}) {
  const uid = useId();
  const qc = useQueryClient();
  const [f, setF] = useState(regua);
  const [sincronizado, setSincronizado] = useState(!carregando);
  if (!sincronizado && !carregando) { setSincronizado(true); setF(regua); }
  const ro = !regua.pode_alterar || carregando || erro;
  const set = <K extends keyof ReguaCrm>(k: K, v: ReguaCrm[K]) => setF((p) => ({ ...p, [k]: v }));

  const salvar = useMutation({
    mutationFn: async () => {
      if (!Number.isInteger(f.relacionamento_dias) || f.relacionamento_dias < DIAS_RELACIONAMENTO_MIN || f.relacionamento_dias > DIAS_RELACIONAMENTO_MAX)
        throw new Error(`Informe a frequência entre ${DIAS_RELACIONAMENTO_MIN} e ${DIAS_RELACIONAMENTO_MAX} dias.`);
      const proprio = (texto: string, fabrica: string) => (texto.trim() && texto.trim() !== fabrica ? texto.trim() : "");
      const { error } = await supabase.rpc("fn_crm_regua_salvar" as never, {
        p_empresa_id: empresaId,
        p_dados: {
          ativo: f.ativo, hora_envio: f.hora_envio, relacionamento_dias: f.relacionamento_dias,
          aniversario_mensagem: proprio(f.aniversario_mensagem, MENSAGEM_ANIVERSARIO_PADRAO),
          relacionamento_mensagem: proprio(f.relacionamento_mensagem, MENSAGEM_RELACIONAMENTO_PADRAO),
        },
      } as never);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["crm_regua"] }); toast.success("Mensagens padrão salvas."); onClose(); },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !salvar.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100%-1rem)] max-w-xl flex-col gap-0 p-0 [&>*]:min-w-0">
        <DialogHeader className="border-b p-4 pr-12 sm:p-6 sm:pr-12">
          <DialogTitle>Mensagens padrão do CRM</DialogTitle>
          <DialogDescription>Valem para toda a empresa quando o contato não tem um texto próprio. Novos contatos começam com esta frequência.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {carregando && <p role="status" className="text-sm text-muted-foreground">Carregando…</p>}
          {erro && <p role="alert" className="text-sm text-destructive">Não foi possível carregar as mensagens padrão. Confira se o script conectcon-crm-consolidado.sql foi executado.</p>}
          {!carregando && !erro && !regua.pode_alterar && <p role="status" className="rounded-md border p-2 text-xs text-muted-foreground">Somente a gestão altera as mensagens padrão.</p>}
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2">
            <span className="text-sm">{f.ativo ? "Mensagens automáticas ligadas" : "Mensagens automáticas pausadas"}</span>
            <Switch checked={f.ativo} disabled={ro} onCheckedChange={(v) => set("ativo", v)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-hora`}>Enviar a partir de</Label>
              <SearchSelect id={`${uid}-hora`} value={String(f.hora_envio)} allowClear={false} disabled={ro} onChange={(v) => set("hora_envio", Number(v) || 9)} options={HORAS} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-dias`}>Relacionamento a cada (dias)</Label>
              <Input id={`${uid}-dias`} type="number" inputMode="numeric" min={DIAS_RELACIONAMENTO_MIN} max={DIAS_RELACIONAMENTO_MAX} disabled={ro}
                value={Number.isFinite(f.relacionamento_dias) ? f.relacionamento_dias : ""} onChange={(e) => set("relacionamento_dias", e.target.value === "" ? Number.NaN : Math.trunc(Number(e.target.value)))} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-aniv`}>Mensagem de aniversário</Label>
            <Textarea id={`${uid}-aniv`} rows={3} maxLength={MENSAGEM_MAX} disabled={ro} value={f.aniversario_mensagem} onChange={(e) => set("aniversario_mensagem", e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-rel`}>Mensagem de relacionamento</Label>
            <Textarea id={`${uid}-rel`} rows={3} maxLength={MENSAGEM_MAX} disabled={ro} value={f.relacionamento_mensagem} onChange={(e) => set("relacionamento_mensagem", e.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground">
            Você pode usar: {VARIAVEIS_MENSAGEM.map((v, i) => <span key={v.chave}>{i > 0 ? ", " : ""}<code className="rounded bg-muted px-1">{v.chave}</code> ({v.descricao})</span>)}.
            Aniversários saem no próprio dia; o relacionamento sai de segunda a sexta.
          </p>
        </div>
        <div className="flex justify-end gap-2 border-t bg-background p-4 sm:px-6">
          <Button type="button" variant="outline" className="min-h-11" disabled={salvar.isPending} onClick={onClose}>{ro ? "Fechar" : "Cancelar"}</Button>
          {!ro && <Button type="button" className="min-h-11" disabled={salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending ? "Salvando..." : "Salvar"}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
