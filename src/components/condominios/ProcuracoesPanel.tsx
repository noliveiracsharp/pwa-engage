import { tr, useIdioma } from "@/lib/i18n";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSignature, Eye, Check, X, Ban, Info } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import { abrirArquivo } from "@/components/layout/VisualizadorArquivo";
import { comprimirImagem } from "@/lib/image-compress";
import { AcaoIcone } from "./AcaoIcone";

const rpc = supabase.rpc.bind(supabase) as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
type Procuracao = { id: string; unidade: string; outorgado_nome: string; outorgado_usuario_id: string | null; status: string; anexo_url: string; validade: string | null; motivo: string | null; pode_revogar: boolean };
type Apoio = { unidades: { id: string; nome: string }[]; procuradores: { id: string; nome: string }[] };
const rotulos: Record<string, string> = { pendente: "Pendente de validação", valida: "Aprovada", recusada: "Recusada", revogada: "Revogada" };
const erro = (e: unknown) => e instanceof Error ? e.message : "Não foi possível concluir a operação.";

/** Um caminho por RPC para pedidos do morador e credenciamento da mesa. */
export function ProcuracoesPanel({ assembleiaId, gestor = false, podeGerir = true }: { assembleiaId: string; gestor?: boolean; podeGerir?: boolean }) {
  useIdioma();
  const qc = useQueryClient();
  const [novo, setNovo] = useState(false);
  const [aprovar, setAprovar] = useState<Procuracao | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const q = useQuery({
    queryKey: ["cond", "procuracoes", assembleiaId, gestor], refetchInterval: 20_000,
    queryFn: async () => { const r = await rpc("cond_procuracoes_listar", { p_assembleia: assembleiaId, p_gestao: gestor }); if (r.error) throw new Error(r.error.message); return (r.data ?? []) as Procuracao[]; },
  });
  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ["cond", "procuracoes", assembleiaId] });
    qc.invalidateQueries({ queryKey: ["cond", "assembleias-minhas"] });
    qc.invalidateQueries({ queryKey: ["cond", "cond_assembleia_presencas"] });
    qc.invalidateQueries({ queryKey: ["cond", "assembleia-resultado", assembleiaId] });
  };
  const decidir = async (p: Procuracao, acao: string) => {
    const motivo = await perguntar({ title: acao === "revogar" ? "Revogar procuração?" : "Recusar procuração?", description: "Informe o motivo. Votos já registrados não serão apagados.", placeholder: "Motivo", required: true });
    if (!motivo?.trim()) return;
    setOcupado(true);
    try { const r = await rpc("cond_procuracao_decidir", { p_id: p.id, p_acao: acao, p_motivo: motivo }); if (r.error) throw new Error(r.error.message); toast.success("Procuração atualizada."); atualizar(); }
    catch (e) { toast.error(erro(e)); } finally { setOcupado(false); }
  };
  const visualizar = async (p: Procuracao) => {
    const r = await supabase.storage.from(p.anexo_url.startsWith(`${assembleiaId}/`) ? "assembleias-procuracoes" : "cond-documentos").createSignedUrl(p.anexo_url, 300);
    if (r.error || !r.data) { toast.error("Não foi possível abrir o documento autorizado."); return; }
    abrirArquivo({ url: r.data.signedUrl, titulo: `Procuração · ${p.unidade}`, nome: p.anexo_url.split("/").pop() ?? "Procuração" });
  };
  return <section className="space-y-3 rounded-xl border bg-card p-4" aria-label="Procurações">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold"><FileSignature className="size-4" />{tr("assembleia.ui24")}</h3>
      {podeGerir && !q.isError && <Button variant="outline" onClick={() => setNovo(true)}>{gestor ? tr("assembleia.ui26") : tr("assembleia.ui25")}</Button>}</div>
    <p className="text-sm text-muted-foreground">Envio antecipado ou credenciamento na hora. A mesa confere o documento e o direito a voto de cada unidade antes de liberar a representação.</p>
    {q.isLoading && <p className="text-sm">{tr("assembleia.ui28")}</p>}
    {q.isError && <div className="space-y-2 text-sm text-destructive"><p>Não foi possível consultar procurações. Verifique a instalação do script de assembleias e suas permissões.</p><Button variant="outline" onClick={() => q.refetch()}>Tentar novamente</Button></div>}
    {!q.isLoading && !q.isError && !q.data?.length && <p className="text-sm text-muted-foreground">{tr("assembleia.ui27")}</p>}
    <ul className="divide-y">{q.data?.map((p) => <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3">
      <div className="min-w-0"><p className="font-medium">{p.unidade} · {p.outorgado_nome}</p><p className="text-xs text-muted-foreground">{rotulos[p.status] ?? p.status}{!p.outorgado_usuario_id ? " · Voto pela mesa (procurador externo)" : " · Voto no próprio acesso"}{p.validade ? ` · Validade: ${p.validade.split("-").reverse().join("/")}` : ""}</p>{p.motivo && <p className="text-xs">Motivo: {p.motivo}</p>}</div>
      <div className="flex flex-wrap justify-end gap-1">
        <AcaoIcone titulo="Visualizar procuração" onClick={() => visualizar(p)}><Eye className="size-4" /></AcaoIcone>
        {podeGerir && gestor && p.status === "pendente" && <><AcaoIcone titulo="Aprovar procuração" disabled={ocupado} onClick={() => setAprovar(p)}><Check className="size-4" /></AcaoIcone><AcaoIcone titulo="Recusar procuração" disabled={ocupado} onClick={() => decidir(p, "recusar")}><X className="size-4" /></AcaoIcone></>}
        {podeGerir && p.pode_revogar && ["pendente", "valida"].includes(p.status) && <AcaoIcone titulo="Revogar procuração" destrutivo disabled={ocupado} onClick={() => decidir(p, "revogar")}><Ban className="size-4" /></AcaoIcone>}
      </div></li>)}</ul>
    {novo && <ProcuracaoForm assembleiaId={assembleiaId} gestor={gestor} onClose={() => setNovo(false)} onSalvo={() => { setNovo(false); atualizar(); }} />}
    {aprovar && <AprovarForm procuracao={aprovar} onClose={() => setAprovar(null)} onSalvo={() => { setAprovar(null); atualizar(); }} />}
  </section>;
}

function ProcuracaoForm({ assembleiaId, gestor, onClose, onSalvo }: { assembleiaId: string; gestor: boolean; onClose: () => void; onSalvo: () => void }) {
  const [unidade, setUnidade] = useState(""); const [usuario, setUsuario] = useState(""); const [externo, setExterno] = useState(false);
  const [nome, setNome] = useState(""); const [documento, setDocumento] = useState(""); const [arquivo, setArquivo] = useState<File | null>(null); const [salvando, setSalvando] = useState(false);
  const q = useQuery({ queryKey: ["cond", "procuracoes-apoio", assembleiaId, gestor], queryFn: async () => { const r = await rpc("cond_procuracoes_apoio", { p_assembleia: assembleiaId, p_gestao: gestor }); if (r.error) throw new Error(r.error.message); return r.data as Apoio; } });
  const salvar = async () => {
    if (!unidade || !arquivo || (externo ? !nome.trim() || !documento.trim() : !usuario)) { toast.error("Informe unidade, procurador e documento da procuração."); return; }
    if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(arquivo.type) || arquivo.size > 10 * 1024 * 1024) { toast.error("Use JPG, PNG, WEBP ou PDF de até 10 MB."); return; }
    setSalvando(true); let path: string | null = null;
    try {
      const f = arquivo.type.startsWith("image/") ? await comprimirImagem(arquivo, "laudo") : arquivo;
      path = `${assembleiaId}/${unidade}/${crypto.randomUUID()}-${f.name.replace(/[^\w.-]/g, "_")}`;
      const up = await supabase.storage.from("assembleias-procuracoes").upload(path, f); if (up.error) throw new Error(up.error.message);
      const r = await rpc("cond_procuracao_solicitar", { p_assembleia: assembleiaId, p_unidade: unidade, p_usuario: externo ? null : usuario, p_nome: externo ? nome.trim() : "", p_documento: externo ? documento.trim() : null, p_anexo: path });
      if (r.error) { await supabase.storage.from("assembleias-procuracoes").remove([path]); path = null; throw new Error(r.error.message); }
      toast.success("Procuração enviada para conferência da mesa."); onSalvo();
    } catch (e) { toast.error(erro(e)); } finally { setSalvando(false); }
  };
  return <Sheet open onOpenChange={(o) => !o && !salvando && onClose()}><SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-none lg:w-[60vw]">
    <SheetHeader className="border-b p-4"><SheetTitle>{gestor ? tr("assembleia.ui26") : tr("assembleia.ui25")}</SheetTitle><SheetDescription>Válida somente para esta assembleia. A indicação não substitui a procuração assinada; a mesa deve conferir seus poderes e validade.</SheetDescription></SheetHeader>
    <div className="flex-1 space-y-4 overflow-y-auto p-4">
      {q.isError ? <p className="text-destructive">Não foi possível carregar as opções autorizadas.</p> : <>
        <div><Label htmlFor="proc-unidade">{tr("assembleia.ui33")}</Label><SearchSelect id="proc-unidade" value={unidade} onChange={setUnidade} options={(q.data?.unidades ?? []).map((u) => ({ value: u.id, label: u.nome }))} /></div>
        <div className="flex items-center justify-between gap-2"><Label htmlFor="proc-externo">{tr("assembleia.ui32")}</Label><Switch id="proc-externo" checked={externo} onCheckedChange={setExterno} /></div>
        {externo ? <><div><Label htmlFor="proc-nome">{tr("assembleia.ui35")}</Label><Input id="proc-nome" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={200} /></div><div><Label htmlFor="proc-doc">{tr("assembleia.ui36")}</Label><Input id="proc-doc" value={documento} onChange={(e) => setDocumento(e.target.value)} maxLength={30} /></div><p className="text-sm text-muted-foreground">A mesa registra os votos com a presença do procurador. Não será criado acesso ao condomínio.</p></>
          : <div><Label htmlFor="proc-usuario">{tr("assembleia.ui34")}</Label><SearchSelect id="proc-usuario" value={usuario} onChange={setUsuario} options={(q.data?.procuradores ?? []).map((u) => ({ value: u.id, label: u.nome }))} /></div>}
        <div><Label htmlFor="proc-arquivo" className="flex items-center gap-1">Procuração assinada * <Info className="size-4" aria-label="PDF ou imagem de até 10 MB; imagens são comprimidas" /></Label><Input id="proc-arquivo" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} /><p className="mt-1 text-xs text-muted-foreground">PDF ou imagem de até 10 MB. Imagens são comprimidas antes do envio.</p></div>
      </>}
    </div><div className="flex justify-end gap-2 border-t p-4"><Button variant="outline" disabled={salvando} onClick={onClose}>{tr("assembleia.ui9")}</Button><Button disabled={salvando || q.isLoading || q.isError} onClick={salvar}>{salvando ? "Enviando…" : tr("assembleia.ui29")}</Button></div>
  </SheetContent></Sheet>;
}

function AprovarForm({ procuracao: p, onClose, onSalvo }: { procuracao: Procuracao; onClose: () => void; onSalvo: () => void }) {
  const [adimplente, setAdimplente] = useState(false); const [presente, setPresente] = useState(false); const [motivo, setMotivo] = useState(""); const [salvando, setSalvando] = useState(false);
  const salvar = async () => {
    if (!(await confirmar({ title: "Aprovar procuração?", description: `${p.unidade} será representada por ${p.outorgado_nome}. Confirme que verificou o documento e os poderes de representação.`, confirmText: "Aprovar" }))) return;
    setSalvando(true);
    try { const r = await rpc("cond_procuracao_decidir", { p_id: p.id, p_acao: "aprovar", p_motivo: motivo, p_adimplente: adimplente, p_presente: presente }); if (r.error) throw new Error(r.error.message); toast.success("Procuração aprovada."); onSalvo(); }
    catch (e) { toast.error(erro(e)); } finally { setSalvando(false); }
  };
  return <Sheet open onOpenChange={(o) => !o && !salvando && onClose()}><SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-none lg:w-[60vw]">
    <SheetHeader className="border-b p-4"><SheetTitle>{tr("assembleia.ui30")}</SheetTitle><SheetDescription>{p.unidade} · {p.outorgado_nome}. A aprovação não confirma presença antecipadamente.</SheetDescription></SheetHeader>
    <div className="flex-1 space-y-4 overflow-y-auto p-4"><div className="flex items-center justify-between gap-2"><Label htmlFor="proc-adimplente">{tr("assembleia.ui31")}</Label><Switch id="proc-adimplente" checked={adimplente} onCheckedChange={setAdimplente} /></div>
      {!adimplente && <div><Label htmlFor="proc-motivo">Justificativa de liberação de voto (opcional)</Label><Input id="proc-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} /><p className="text-xs text-muted-foreground">Sem confirmação de adimplência ou liberação justificada, participa como ouvinte.</p></div>}
      <div className="flex items-center justify-between gap-2"><Label htmlFor="proc-presente">Procurador presente: registrar check-in agora</Label><Switch id="proc-presente" checked={presente} onCheckedChange={setPresente} /></div><p className="text-sm text-muted-foreground">Check-in imediato somente com a assembleia em sessão. Antes disso, aprove sem marcar presença.</p>
    </div><div className="flex justify-end gap-2 border-t p-4"><Button variant="outline" onClick={onClose} disabled={salvando}>{tr("assembleia.ui9")}</Button><Button onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : tr("assembleia.ui38")}</Button></div>
  </SheetContent></Sheet>;
}
