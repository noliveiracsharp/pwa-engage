import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookmarkPlus, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import { cn } from "@/lib/utils";
import {
  aplicarModelo, blocoPreenchido, dadosDoModelo, modeloComNome, modelosNaoInstalados, nomeModeloValido, type ModeloHttp,
} from "@/lib/fluxos-http-modelos";

const rpc = (fn: string, args: Record<string, unknown>) => supabase.rpc(fn as never, args as never);

/** Modelos de requisição da empresa em que se está trabalhando. */
export function useModelosHttp(empresaId: string | null) {
  return useQuery({
    queryKey: ["fluxos_http_modelos", empresaId],
    enabled: !!empresaId,
    retry: false,
    staleTime: 60_000,
    queryFn: async (): Promise<ModeloHttp[]> => {
      const { data, error } = await rpc("fn_fluxos_http_modelos", { p_empresa: empresaId });
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<Record<string, unknown>>).map((m) => ({
        id: String(m["id"]), nome: String(m["nome"] ?? ""), padrao: m["padrao"] === true,
        dados: (m["dados"] && typeof m["dados"] === "object" ? m["dados"] : {}) as Record<string, unknown>,
      }));
    },
  });
}

/** Guarda a requisição deste bloco como modelo e traz modelos salvos para o bloco (sempre como cópia). */
export function ModelosHttp({ empresaId, d, aplicar }: { empresaId: string | null; d: Record<string, unknown>; aplicar: (patch: Record<string, unknown>) => void }) {
  const qc = useQueryClient();
  const q = useModelosHttp(empresaId);
  const modelos = q.data ?? [];
  const recarregar = () => qc.invalidateQueries({ queryKey: ["fluxos_http_modelos"] });
  const falhou = (acao: string, msg: string) =>
    toast.error(acao, { description: modelosNaoInstalados(msg) ? "Execute o script conectcon-fluxos-http-modelos.sql no banco e tente de novo." : msg });

  const usar = async (id: string) => {
    const m = modelos.find((x) => x.id === id);
    if (!m) return;
    if (blocoPreenchido(d) && !await confirmar({ title: `Usar o modelo "${m.nome}"?`, description: "Endereço, cabeçalhos, corpo e tratamento de erro deste bloco serão trocados pelos do modelo. O título do bloco continua o mesmo." })) return;
    aplicar(aplicarModelo(m.dados));
    toast.success(`Modelo "${m.nome}" aplicado`, { description: "É uma cópia: você pode ajustar este bloco sem alterar o modelo." });
  };

  const salvar = async () => {
    if (!empresaId) return;
    const nome = await perguntar({ title: "Nome do modelo", defaultValue: String(d["titulo"] ?? "").trim(), required: true });
    if (nome === null) return;
    const invalido = nomeModeloValido(nome);
    if (invalido) { toast.error(invalido); return; }
    const existente = modeloComNome(modelos, nome);
    if (existente && !await confirmar({ title: `Atualizar o modelo "${existente.nome}"?`, description: "Já existe um modelo com este nome. Ele passará a ter os dados deste bloco; fluxos que já usaram o modelo não mudam." })) return;
    const { error } = await rpc("fn_fluxo_http_modelo_salvar", { p_empresa: empresaId, p_nome: nome.trim(), p_dados: dadosDoModelo(d), p_padrao: null });
    if (error) { falhou("Não foi possível salvar o modelo", error.message); return; }
    await recarregar();
    toast.success(existente ? "Modelo atualizado" : "Modelo salvo", { description: "Ele já pode ser usado em qualquer fluxo desta empresa." });
  };

  const alternarPadrao = async (m: ModeloHttp) => {
    const { error } = await rpc("fn_fluxo_http_modelo_padrao", { p_id: m.id, p_padrao: !m.padrao });
    if (error) { falhou("Não foi possível alterar o modelo padrão", error.message); return; }
    await recarregar();
    toast.success(m.padrao ? "Os novos blocos voltam a nascer em branco" : `Novos blocos de requisição nascerão com "${m.nome}"`);
  };

  const excluir = async (m: ModeloHttp) => {
    if (!await confirmar({ title: `Excluir o modelo "${m.nome}"?`, description: "Os fluxos que já usaram este modelo continuam funcionando, pois guardam a própria cópia.", destructive: true })) return;
    const { error } = await rpc("fn_fluxo_http_modelo_excluir", { p_id: m.id });
    if (error) { falhou("Não foi possível excluir o modelo", error.message); return; }
    await recarregar();
    toast.success("Modelo excluído");
  };

  const semScript = q.isError && modelosNaoInstalados(q.error.message);

  return (
    <section aria-labelledby="modelos-http-titulo" className="space-y-2 rounded-md border bg-muted/30 p-3">
      <h3 id="modelos-http-titulo" className="text-sm font-medium leading-none">Modelos de requisição</h3>
      {semScript ? (
        <p className="text-xs text-muted-foreground">Para guardar requisições e usá-las em outros fluxos, execute o script <b>conectcon-fluxos-http-modelos.sql</b> no banco.</p>
      ) : q.isError ? (
        <p className="text-xs text-destructive">Não foi possível carregar os modelos: {q.error.message}</p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Select value="" onValueChange={(v) => void usar(v)} disabled={!modelos.length}>
              <SelectTrigger className="h-10 w-full" aria-label="Usar um modelo salvo">
                <SelectValue placeholder={q.isLoading ? "Carregando modelos…" : modelos.length ? "Usar um modelo salvo…" : "Nenhum modelo salvo ainda"} />
              </SelectTrigger>
              <SelectContent searchable>
                {modelos.map((m) => <SelectItem key={m.id} value={m.id}>{m.padrao ? `${m.nome} (padrão)` : m.nome}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" className="h-10" onClick={() => void salvar()} disabled={!empresaId}>
              <BookmarkPlus className="size-4" aria-hidden="true" /> Salvar como modelo
            </Button>
          </div>
          {modelos.length > 0 && (
            <ul className="divide-y rounded-md border bg-background" aria-label="Modelos salvos">
              {modelos.map((m) => (
                <li key={m.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 py-0.5 pl-3 pr-1">
                  <span className="min-w-0 truncate text-sm" title={m.nome}>{m.nome}{m.padrao && <span className="text-muted-foreground"> · padrão dos novos blocos</span>}</span>
                  <span className="flex shrink-0">
                    <Button type="button" variant="ghost" size="icon" className="size-9" aria-pressed={m.padrao}
                      aria-label={m.padrao ? `Deixar de usar ${m.nome} como padrão` : `Usar ${m.nome} como padrão dos novos blocos`}
                      title={m.padrao ? "Deixar de usar como padrão" : "Usar como padrão dos novos blocos"} onClick={() => void alternarPadrao(m)}>
                      <Star className={cn("size-4", m.padrao && "fill-current text-warning")} aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="size-9 text-destructive" aria-label={`Excluir o modelo ${m.nome}`} title="Excluir modelo" onClick={() => void excluir(m)}>
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">O bloco recebe uma cópia do modelo: mudar o modelo depois não altera os fluxos. O modelo com a estrela preenche os novos blocos de requisição.</p>
        </>
      )}
    </section>
  );
}
