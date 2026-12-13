import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { CONFIG_MANUTENCOES, validarConfigManutencoes, type ConfigManutencoes } from "@/lib/cond-manutencoes-config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
// External user database RPCs are shipped as SQL in Files.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export function useConfigManutencoes(condominioId: string) {
  return useQuery({
    queryKey: ["cond", "manutencoes-config", condominioId], enabled: !!condominioId, retry: false,
    queryFn: async (): Promise<{ valores: ConfigManutencoes; instalado: boolean }> => {
      const { data, error } = await db.rpc("cond_manutencoes_config_ler", { p_condominio: condominioId });
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883") return { valores: CONFIG_MANUTENCOES, instalado: false };
        throw error;
      }
      return { valores: data as ConfigManutencoes, instalado: true };
    },
  });
}
export function ManutencoesConfig({ condominioId, valores, podeEditar, instalado }: { condominioId: string; valores: ConfigManutencoes; podeEditar: boolean; instalado: boolean }) {
  const [v, setV] = useState(valores), [salvando, setSalvando] = useState(false);
  const qc = useQueryClient();
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault(); if (!podeEditar || !instalado) return;
    const erro = validarConfigManutencoes(v); if (erro) return void toast.error(erro);
    setSalvando(true);
    try {
      const { data, error } = await db.rpc("cond_manutencoes_config_salvar", { p_condominio: condominioId, p_valores: v });
      if (error) throw error;
      setV(data as ConfigManutencoes);
      qc.setQueryData(["cond", "manutencoes-config", condominioId], { valores: data, instalado: true });
      toast.success("Configurações salvas. Os planos existentes não foram alterados.");
    } catch (e) { toast.error((e as Error).message || "Não foi possível salvar as configurações."); }
    finally { setSalvando(false); }
  };
  return <form onSubmit={salvar} className="max-w-3xl space-y-5 rounded-lg border bg-card p-4">
    <div><h3 className="font-semibold">Configurações de Manutenções</h3><p className="mt-1 text-sm text-muted-foreground">Padrões deste condomínio para novos planos. Planos e ordens existentes mantêm suas datas, horários e antecedências.</p></div>
    {!instalado && <p role="status" className="text-sm text-warning">Para salvar, execute atendeai-condominios-manutencoes-config.sql. Enquanto isso, permanecem os padrões anteriores.</p>}
    <fieldset disabled={!podeEditar || !instalado || salvando} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="mc-ant">Gerar OS preventiva com antecedência (dias)</Label><Input id="mc-ant" type="number" min={0} max={365} value={Number.isNaN(v.antecedencia_dias) ? "" : v.antecedencia_dias} onChange={e => setV(o => ({ ...o, antecedencia_dias: e.target.value === "" ? NaN : Number(e.target.value) }))} /><p className="text-xs text-muted-foreground">0 gera na data prevista. Cada novo plano recebe este padrão e pode ter sua própria antecedência.</p></div>
        <div className="space-y-1.5"><Label htmlFor="mc-hora">Horário padrão</Label><Input id="mc-hora" type="time" value={v.horario} onChange={e => setV(o => ({ ...o, horario: e.target.value }))} /></div>
      </div>
      {([ ["exigir_justificativa", "Exigir justificativa para concluir em atraso"], ["avisar_whatsapp", "Avisar responsáveis por WhatsApp"], ["avisar_email", "Avisar responsáveis por e-mail"] ] as const).map(([campo, texto]) => <div key={campo} className="flex items-center justify-between gap-4"><Label htmlFor={`mc-${campo}`} className="leading-normal">{texto}</Label><Switch id={`mc-${campo}`} checked={v[campo]} onCheckedChange={x => setV(o => ({ ...o, [campo]: x }))} /></div>)}
    </fieldset>
    <p className="text-xs text-muted-foreground">Os canais são usados ao concluir e avisar. Desativar os dois permite concluir sem enviar. A geração automática acontece ao abrir o módulo com permissão de criação; não é uma rotina independente da tela.</p>
    {podeEditar && <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-card pt-4"><Button type="button" variant="outline" disabled={salvando} onClick={() => setV(valores)}>Cancelar</Button><Button type="submit" disabled={salvando || !instalado}>{salvando ? "Salvando…" : "Salvar configurações"}</Button></div>}
  </form>;
}
