import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Ban, Eraser, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { formatBRL } from "@/lib/orcamentos";
import { cn } from "@/lib/utils";
import {
  confirmacaoValida, erroExpurgo, operacionalOrdenado, temFaturamentoExterno, vinculosPorEmpresa,
  type DiagnosticoExpurgo, type ErroExpurgo, type OpcaoExpurgo,
} from "@/lib/empresa-expurgo";

type Alvo = { id: string; nome: string };

const n = (v: number) => Number(v).toLocaleString("pt-BR");

/** Excluir empresa (Master): diagnóstico + inativar, expurgo operacional ou expurgo total. */
export function ExpurgoEmpresaDialog({ alvo, onClose }: { alvo: Alvo | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [opcao, setOpcao] = useState<OpcaoExpurgo>("inativar");
  const [digitado, setDigitado] = useState("");
  const [executando, setExecutando] = useState(false);
  const [falha, setFalha] = useState<ErroExpurgo | null>(null);

  const diag = useQuery({
    queryKey: ["empresa-expurgo", alvo?.id],
    enabled: !!alvo,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async (): Promise<DiagnosticoExpurgo> => {
      const { data, error } = await supabase.rpc("fn_empresa_expurgo_diagnostico" as never, { p_empresa: alvo?.id } as never);
      if (error) throw error;
      return data as unknown as DiagnosticoExpurgo;
    },
  });
  const d = diag.data;
  const ativa = d?.empresa.status !== false;

  useEffect(() => {
    setDigitado("");
    setFalha(null);
    setExecutando(false);
  }, [alvo?.id]);
  useEffect(() => { setOpcao(ativa ? "inativar" : "reativar"); }, [ativa, alvo?.id]);

  const proprios = useMemo(() => (d ? operacionalOrdenado(d) : []), [d]);
  const vinculos = useMemo(() => (d ? vinculosPorEmpresa(d) : []), [d]);
  const faturamento = d ? temFaturamentoExterno(d) : false;
  const nome = d?.empresa.nome ?? alvo?.nome ?? "";
  const destrutiva = opcao === "operacional" || opcao === "total";
  const bloqueada = (d?.bloqueios.length ?? 0) > 0;
  const erroLeitura = diag.error ? erroExpurgo(diag.error as { code?: string; message?: string }) : null;
  const pode = !!d && !executando && confirmacaoValida(opcao, nome, digitado) && !(bloqueada && opcao !== "reativar");

  const fechar = () => { if (!executando) onClose(); };

  const executar = async (forcar = false) => {
    if (!alvo || !d) return;
    setExecutando(true);
    setFalha(null);
    const { error } = destrutiva
      ? await supabase.rpc("fn_empresa_expurgar" as never, { p_empresa: alvo.id, p_modo: opcao, p_confirmacao: digitado, p_forcar: forcar } as never)
      : await supabase.rpc("fn_empresa_situacao" as never, { p_empresa: alvo.id, p_ativa: opcao === "reativar" } as never);
    if (error) {
      const f = erroExpurgo(error, { id: alvo.id, modo: opcao, nome });
      setExecutando(false);
      if (f.podeForcar && !forcar) {
        const ok = await confirmar({
          title: "Outra empresa depende destes dados",
          description: `${f.mensagem} Nada foi apagado. Deseja apagar também esses registros da outra empresa e concluir o expurgo?`,
          confirmText: "Apagar também e concluir",
          destructive: true,
        });
        if (ok) return executar(true);
      }
      setFalha(f);
      return;
    }
    await qc.invalidateQueries();
    toast.success(
      opcao === "inativar" ? `${nome} foi inativada e os acessos bloqueados.`
        : opcao === "reativar" ? `${nome} foi reativada.`
        : opcao === "operacional" ? `Dados de ${nome} apagados. O cadastro e o faturamento foram mantidos.`
        : `${nome} foi apagada definitivamente.`,
    );
    setExecutando(false);
    onClose();
  };

  const opcoes: { id: OpcaoExpurgo; icone: typeof Ban; titulo: string; texto: string; perigo?: boolean }[] = [
    ativa
      ? { id: "inativar", icone: Ban, titulo: "Inativar empresa", texto: "Nada é apagado. O cadastro fica inativo e os usuários dela deixam de conseguir entrar (em até 1 hora para quem já está logado)." }
      : { id: "reativar", icone: RotateCcw, titulo: "Reativar empresa", texto: "Volta o cadastro para ativo e libera novamente os acessos dos usuários dela." },
    {
      id: "operacional", icone: Eraser, perigo: true, titulo: "Apagar os dados e manter o faturamento",
      texto: "Apaga tudo o que a empresa lançou no sistema (usuários, perfis, kanban, atendimentos, financeiro próprio, condomínios cadastrados por ela). O cadastro continua como cliente, com os títulos, notas e contratos das outras empresas intactos.",
    },
    {
      id: "total", icone: Trash2, perigo: true, titulo: "Apagar tudo definitivamente",
      texto: "Além dos dados dela, apaga o cadastro e os registros das outras empresas ligados a ela, inclusive o faturamento.",
    },
  ];

  return (
    <Dialog open={!!alvo} onOpenChange={(o) => { if (!o) fechar(); }}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1.5rem)] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b p-4 pr-10 text-left sm:p-6 sm:pr-12">
          <DialogTitle className="break-words">Excluir {nome || "empresa"}</DialogTitle>
          <DialogDescription>Veja o que existe ligado a esta empresa e escolha o que fazer.</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {diag.isLoading && (
            <p className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" /> Levantando os dados da empresa…</p>
          )}
          {erroLeitura && (
            <div role="alert" className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border p-3 text-sm">{erroLeitura.mensagem}</div>
          )}

          {d && (
            <>
              {bloqueada && (
                <div role="alert" className="border-destructive/40 bg-destructive/10 rounded-md border p-3 text-sm">
                  <p className="text-destructive flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 shrink-0" /> Esta empresa não pode ser inativada nem expurgada</p>
                  <ul className="mt-1 list-disc pl-5">{d.bloqueios.map((b) => <li key={b}>{b}</li>)}</ul>
                </div>
              )}

              <section aria-label="Dados da empresa" className="rounded-md border p-3">
                <h3 className="text-sm font-semibold">Dados da empresa no sistema</h3>
                {proprios.length === 0 && d.cadastros.total === 0 ? (
                  <p className="text-muted-foreground mt-1 text-sm">Nenhum dado próprio encontrado.</p>
                ) : (
                  <>
                    <p className="text-muted-foreground mt-1 text-sm">
                      {n(d.usuarios)} usuário(s), {n(d.logins)} com login
                      {d.cadastros.total > 0 && <> · {n(d.cadastros.total)} cliente(s)/condomínio(s) cadastrados por ela, apagados junto com seus dados{d.cadastros.nomes.length > 0 && <> ({d.cadastros.nomes.join(", ")}{d.cadastros.total > d.cadastros.nomes.length ? "…" : ""})</>}</>}
                    </p>
                    <ul className="mt-2 grid max-h-44 grid-cols-1 gap-x-6 gap-y-1 overflow-y-auto text-sm sm:grid-cols-2">
                      {proprios.map((o) => (
                        <li key={o.rotulo} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                          <span className="truncate">{o.rotulo}</span><span className="tabular-nums font-medium">{n(o.qtd)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              <section aria-label="Vínculos com outras empresas" className="rounded-md border p-3">
                <h3 className="text-sm font-semibold">Vínculos com outras empresas</h3>
                {vinculos.length === 0 ? (
                  <p className="text-muted-foreground mt-1 text-sm">Nenhuma outra empresa tem faturamento ou registros ligados a esta.</p>
                ) : (
                  <div className="mt-2 max-h-44 space-y-3 overflow-y-auto text-sm">
                    {vinculos.map((g) => (
                      <div key={g.empresa}>
                        <p className="font-medium">{g.empresa}</p>
                        <ul className="mt-1 space-y-1">
                          {g.linhas.map((l) => (
                            <li key={l.rotulo} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                              <span className="min-w-0">
                                <span className="break-words">{l.rotulo}</span>
                                {opcao === "total" && <span className="text-destructive"> — {l.acao === "apagar" ? "será apagado" : "perde o vínculo"}</span>}
                              </span>
                              <span className="tabular-nums whitespace-nowrap">{n(l.qtd)}{l.valor !== null && <> · {formatBRL(l.valor)}</>}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
                {vinculos.length > 0 && opcao !== "total" && (
                  <p className="text-muted-foreground mt-2 text-xs">Estes registros são mantidos, a menos que você escolha apagar tudo.</p>
                )}
              </section>

              <div role="radiogroup" aria-label="O que deseja fazer" className="space-y-2">
                {opcoes.map((o) => {
                  const marcada = opcao === o.id;
                  const Icone = o.icone;
                  return (
                    <button
                      key={o.id} type="button" role="radio" aria-checked={marcada}
                      disabled={executando || (bloqueada && o.id !== "reativar")}
                      onClick={() => { setOpcao(o.id); setFalha(null); }}
                      className={cn(
                        "grid w-full grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-md border p-3 text-left transition-colors disabled:opacity-50",
                        "focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-2",
                        marcada ? (o.perigo ? "border-destructive bg-destructive/10" : "border-primary bg-primary/10") : "hover:bg-muted/50",
                      )}
                    >
                      <Icone className={cn("mt-0.5 h-4 w-4 shrink-0", o.perigo && "text-destructive")} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{o.titulo}</span>
                        <span className="text-muted-foreground block text-xs">{o.texto}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {opcao === "total" && faturamento && (
                <div role="alert" className="border-destructive/40 bg-destructive/10 flex gap-2 rounded-md border p-3 text-sm">
                  <AlertTriangle className="text-destructive mt-0.5 h-4 w-4 shrink-0" />
                  <p>Há faturamento de outras empresas contra esta. Ao apagar tudo, os títulos, notas e cobranças listados acima serão removidos do financeiro dessas empresas.</p>
                </div>
              )}

              {destrutiva && !bloqueada && (
                <div className="space-y-1.5">
                  <Label htmlFor="expurgo-confirmacao">Para confirmar, digite o nome da empresa: <span className="font-semibold break-words">{nome}</span></Label>
                  <Input
                    id="expurgo-confirmacao" value={digitado} autoComplete="off" disabled={executando}
                    onChange={(e) => setDigitado(e.target.value)} placeholder={nome}
                  />
                  <p className="text-muted-foreground text-xs">Esta ação não pode ser desfeita. Arquivos enviados (anexos e imagens) permanecem no armazenamento.</p>
                </div>
              )}

              {falha && (
                <div role="alert" className="border-destructive/40 bg-destructive/10 rounded-md border p-3 text-sm">
                  <p>{falha.mensagem}</p>
                  {falha.comandoSql && <pre className="bg-background mt-2 overflow-x-auto rounded border p-2 text-xs">{falha.comandoSql}</pre>}
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="flex-row justify-end gap-2 border-t p-4 sm:px-6">
          <Button type="button" variant="outline" onClick={fechar} disabled={executando}>Cancelar</Button>
          <Button type="button" variant={destrutiva ? "destructive" : "default"} disabled={!pode} onClick={() => void executar()}>
            {executando && <Loader2 className="h-4 w-4 animate-spin" />}
            {opcao === "inativar" ? "Inativar" : opcao === "reativar" ? "Reativar" : opcao === "operacional" ? "Apagar os dados" : "Apagar tudo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
