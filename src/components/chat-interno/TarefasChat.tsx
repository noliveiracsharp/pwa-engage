import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { abrirArquivo } from "@/components/layout/VisualizadorArquivo";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Check, CheckCircle2, Download, FileText, HelpCircle, Loader2, Maximize2, MessageSquare, Paperclip, Plus, X } from "lucide-react";
import { PlannerPainel, ItemLinha, usePlannerItens } from "@/components/chat-interno/PlannerPainel";
import { TarefaDetalhe, registrarEvento } from "@/components/chat-interno/TarefaDetalhe";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { diaDoItem, lerEventos, ordenar, PRIORIDADES, FAIXAS_PROGRESSO, type Prioridade, type PlannerItem } from "@/lib/planner";
import { progressoCor } from "@/lib/projetos";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { pick, type Row } from "@/lib/row";
import { cn } from "@/lib/utils";
import { comprimirImagem } from "@/lib/image-compress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TextoRico } from "@/components/ui/texto-rico";
import { htmlParaTexto } from "@/lib/html-texto";
import { confirmar, perguntar } from "@/components/layout/DialogoGlobal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { lerPlanner } from "@/lib/planner-escopo";

const T = "tarefas_usuarios";
type Anexo = { url: string; nome: string; tipo: string };

const STATUS: Record<string, { label: string; cls: string }> = {
  aguardando: { label: "Aguardando aceite", cls: "bg-warning/15 text-warning" },
  andamento: { label: "Em andamento", cls: "bg-primary/15 text-primary" },
  recusada: { label: "Recusada", cls: "bg-destructive/15 text-destructive" },
  concluida: { label: "Concluída", cls: "bg-success/15 text-success" },
};

const dataBR = (v: unknown) => {
  const s = String(v ?? "");
  if (!s) return "—";
  const [a, m, d] = s.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};
const hoje = () => new Date().toISOString().slice(0, 10);
const tb = () => supabase.from(T as never) as unknown as ReturnType<typeof supabase.from>;

/** Tarefas entre usuários dentro do Chat da equipe, com aceite/recusa justificada. */
export function TarefasChat({ me, empresaId, usuarios, onAvisar }: {
  me: string; empresaId: string; usuarios: Row[];
  onAvisar: (usuarioId: string, texto: string) => Promise<void>;
}) {
  const qc = useQueryClient();
  const [aba, setAba] = useState<"minhas" | "delegadas">("minhas");
  const [visao, setVisao] = useState<"hoje" | "proximos" | "backlog" | "concluidas">("hoje");
  const [expandido, setExpandido] = useState(false);
  const planner = usePlannerItens(me, me, empresaId);
  const [aberta, setAberta] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);
  const nomes = useMemo(() => new Map(usuarios.map((u) => [String(u["id"]), String(pick(u, ["nome"], "Usuário"))])), [usuarios]);
  const nome = (id: unknown) => (String(id) === me ? "Você" : nomes.get(String(id)) ?? "Usuário");
  const key = ["tarefas-usuarios", me, empresaId];

  const { data: tarefas = [], isLoading, error: erroTarefas } = useQuery({
    queryKey: key,
    enabled: !!me && !!empresaId,
    queryFn: async () => {
      return lerPlanner<Row[]>("fn_planner_tarefas", { p_empresa_id: empresaId, p_usuario_id: me });
    },
  });

  useEffect(() => {
    if (!me) return;
    const ch = supabase.channel(`tarefas:${me}`)
      .on("postgres_changes", { event: "*", schema: "public", table: T }, () => void qc.invalidateQueries({ queryKey: key }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const lista = tarefas.filter((t) => aba === "minhas" ? String(t["responsavel_id"]) === me && t["status"] === "aguardando" : String(t["criado_por"]) === me && String(t["responsavel_id"]) !== me);
  const ativos = planner.itens.filter((i) => i.status === "aberta" || i.status === "concluida");
  const h = hoje();
  const doDia = ordenar(ativos.filter((i) => {
    const d = diaDoItem(i);
    if (visao === "concluidas") return i.status === "concluida";
    if (i.status === "concluida") return visao === "hoje" && d === h;
    if (visao === "hoje") return !!d && d <= h;
    if (visao === "proximos") return !!d && d > h;
    return !d;
  }));
  const pendentes = tarefas.filter((t) => String(t["responsavel_id"]) === me && t["status"] === "aguardando").length;

  const avisarConclusao = async (i: PlannerItem) => {
    if (i.criadoPor && i.criadoPor !== me) await onAvisar(i.criadoPor, `🏁 ${nome(me) === "Você" ? (nomes.get(me) ?? "O responsável") : nome(me)} concluiu a tarefa "${i.titulo}" (100%).`).catch(() => undefined);
  };
  const progredir = async (i: PlannerItem, p: number) => {
    const ok = await planner.definirProgresso(i, p);
    if (ok && p >= 100 && i.status !== "concluida") await avisarConclusao(i);
  };
  const concluirItem = async (i: PlannerItem, feito: boolean) => {
    await planner.concluir(i, feito);
    if (feito && i.origem === "tarefa") await avisarConclusao(i);
  };

  const atualizar = async (t: Row, patch: Record<string, unknown>, aviso: string) => {
    const { error } = await tb().update(patch as never).eq("id", String(t["id"]));
    if (error) { toast.error(error.message); return; }
    void qc.invalidateQueries({ queryKey: key });
    planner.recarregar();
    const criador = String(t["criado_por"]);
    if (criador !== me) await onAvisar(criador, aviso).catch(() => undefined);
  };

  const perguntar = async (t: Row, pergunta: string) => {
    const erro = await registrarEvento(String(t["id"]), me, `❓ Pediu mais informações: ${pergunta}`, "comentario");
    if (erro) { toast.error(erro); return; }
    toast.success("Pergunta enviada para quem delegou.");
    void qc.invalidateQueries({ queryKey: key });
    const criador = String(t["criado_por"]);
    if (criador !== me) await onAvisar(criador, `❓ Pedido de mais informações na tarefa "${String(t["titulo"] ?? "")}": ${pergunta}`).catch(() => undefined);
  };

  const apagarTarefa = async (id: string, titulo: string) => {
    const ok = await confirmar({ title: "Apagar tarefa?", description: `A tarefa "${titulo}" será apagada definitivamente.`, destructive: true });
    if (!ok) return;
    const { data, error } = await tb().delete().eq("id", id).eq("criado_por", me).select("id");
    if (error || !data?.length) { toast.error(error?.message ?? "Não foi possível apagar. Rode o script atendeai-tarefas-apagar.sql no banco."); return; }
    toast.success("Tarefa apagada.");
    void qc.invalidateQueries({ queryKey: key });
  };
  const minhaCriacao = new Map(tarefas.filter((t) => String(t["criado_por"]) === me).map((t) => [String(t["id"]), String(t["titulo"] ?? "")]));

  if (criando) return <NovaTarefa me={me} empresaId={empresaId} usuarios={usuarios} onCancel={() => setCriando(false)} onSaved={async (resp, titulo) => {
    setCriando(false);
    void qc.invalidateQueries({ queryKey: key });
    if (resp !== me) await onAvisar(resp, `📋 Nova tarefa para você: "${titulo}". Abra a aba Tarefas para aceitar ou recusar.`).catch(() => undefined);
  }} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="grid flex-1 grid-cols-2 rounded-md bg-muted p-0.5 text-xs">
          {(["minhas", "delegadas"] as const).map((a) => (
            <button key={a} type="button" onClick={() => setAba(a)} className={cn("rounded px-2 py-1.5 font-medium", aba === a && "bg-background shadow-sm")}>
              {a === "minhas" ? `Minhas${pendentes ? ` (${pendentes})` : ""}` : "Delegadas por mim"}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={() => setCriando(true)}><Plus className="mr-1 h-4 w-4" /> Nova</Button>
        <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Expandir planner" title="Expandir planner" onClick={() => setExpandido(true)}><Maximize2 className="h-4 w-4" /></Button>
      </div>
      <TarefaDetalhe id={aberta} me={me} usuarios={usuarios} onFechar={() => setAberta(null)} onAvisar={onAvisar} />
      {expandido && <PlannerPainel onAvisar={onAvisar} me={me} empresaId={empresaId} usuarios={usuarios} onFechar={() => setExpandido(false)} />}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="space-y-2 px-3 pb-3">
          {erroTarefas && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{erroTarefas.message}</p>}
          {isLoading && <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted-foreground" />}
          {aba === "minhas" && lista.length > 0 && <p className="pt-1 text-[11px] font-semibold text-warning">Aguardando seu aceite</p>}
          {lista.map((t) => <CardTarefa key={String(t["id"])} t={t} me={me} nome={nome} onAtualizar={atualizar} onApagar={apagarTarefa} onPerguntar={perguntar} onAbrir={() => setAberta(String(t["id"]))} />)}
          {!isLoading && !erroTarefas && lista.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{aba === "minhas" ? "Nada aguardando seu aceite. As tarefas aceitas ficam na Agenda e no Quadro semanal." : "Nenhuma tarefa delegada."}</p>}
        </div>
      </div>
    </div>
  );
}

function CardTarefa({ t, me, nome, onAtualizar, onApagar, onPerguntar, onAbrir }: {
  t: Row; onAbrir: () => void; me: string; nome: (id: unknown) => string; onApagar: (id: string, titulo: string) => Promise<void>;
  onAtualizar: (t: Row, patch: Record<string, unknown>, aviso: string) => Promise<void>;
  onPerguntar: (t: Row, pergunta: string) => Promise<void>;
}) {
  const [modo, setModo] = useState<null | "aceitar" | "info" | "recusar">(null);
  const [motivo, setMotivo] = useState("");
  const [previsao, setPrevisao] = useState("");
  const [duvida, setDuvida] = useState("");
  const [imagem, setImagem] = useState<Anexo | null>(null);
  const st = STATUS[String(t["status"])] ?? STATUS["aguardando"]!;
  const souResp = String(t["responsavel_id"]) === me;
  const titulo = String(t["titulo"] ?? "");
  const anexos = (Array.isArray(t["anexos"]) ? t["anexos"] : []) as Anexo[];
  const atrasada = t["status"] === "andamento" && !!t["data_entrega"] && String(t["data_entrega"]) < hoje();

  return (
    <div className="rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex items-start gap-2">
        <p className="flex-1 font-semibold">{titulo}</p>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", st.cls)}>{st.label}</span>
        {String(t["criado_por"]) === me && (
          <Button size="icon" variant="ghost" className="-my-1 h-6 w-6 shrink-0 text-destructive" title="Apagar tarefa" aria-label="Apagar tarefa" onClick={() => void onApagar(String(t["id"]), titulo)}><Trash2 className="h-3.5 w-3.5" /></Button>
        )}
      </div>
      {t["descricao"] ? <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{htmlParaTexto(String(t["descricao"]))}</p> : null}
      <div className="mt-2 grid grid-cols-2 gap-x-2 text-[11px] text-muted-foreground">
        <span>De: <b className="text-foreground">{nome(t["criado_por"])}</b></span>
        <span>Para: <b className="text-foreground">{nome(t["responsavel_id"])}</b></span>
        <span>Solicitada: {dataBR(t["data_solicitacao"])}</span>
        <span className={cn(atrasada && "font-semibold text-destructive")}>Entrega: {dataBR(t["data_entrega"])}</span>
      </div>
      {anexos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {anexos.map((a, i) => a.tipo === "imagem"
            ? <button key={i} type="button" aria-label={`Ver imagem ${a.nome}`} onClick={() => abrirArquivo({ url: a.url, titulo: a.nome || "Imagem", nome: a.nome, tipo: "image/*" })}><img src={a.url} alt={a.nome} className="h-12 w-12 rounded object-cover" /></button>
            : <button key={i} type="button" onClick={() => abrirArquivo({ url: a.url, titulo: a.nome || "Arquivo", nome: a.nome })} className="flex items-center gap-1 text-xs underline"><FileText className="h-3 w-3" />{a.nome}</button>)}
        </div>
      )}
      {(() => {
        const coms = lerEventos(t["comentarios"]).filter((e) => e.tipo === "comentario").slice(-3);
        return (
          <div className="mt-2 space-y-1.5">
            {coms.map((e) => (
              <div key={e.id} className="rounded-md border border-border bg-muted/50 p-2 text-xs">
                <p className="text-[10px] text-muted-foreground"><b className="text-foreground">{nome(e.autor_id)}</b> • {new Date(e.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</p>
                <p className="mt-0.5 whitespace-pre-wrap">{e.texto}</p>
              </div>
            ))}
            <Button size="sm" variant="outline" className="w-full" onClick={onAbrir}>
              <MessageSquare className="mr-1 h-4 w-4" /> {coms.length ? "Responder / ver histórico" : "Comentar / ver detalhes"}
            </Button>
          </div>
        );
      })()}
      {t["status"] === "recusada" && t["motivo_recusa"] ? <p className="mt-2 rounded bg-destructive/10 p-2 text-xs text-destructive">Motivo: {String(t["motivo_recusa"])}</p> : null}

      {souResp && t["status"] === "aguardando" && modo === null && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Button size="sm" onClick={() => { setPrevisao(String(t["data_entrega"] ?? "").slice(0, 10)); setModo("aceitar"); }}>
            <Check className="mr-1 h-4 w-4" /> Aceitar
          </Button>
          <Button size="sm" variant="outline" onClick={() => setModo("info")}><HelpCircle className="mr-1 h-4 w-4" /> Pedir info</Button>
          <Button size="sm" variant="outline" onClick={() => setModo("recusar")}><X className="mr-1 h-4 w-4" /> Recusar</Button>
        </div>
      )}
      {modo === "aceitar" && (
        <div className="mt-3 space-y-2">
          <Label htmlFor={`prev-${String(t["id"])}`}>Quando você vai entregar?</Label>
          <Input id={`prev-${String(t["id"])}`} type="date" min={hoje()} value={previsao} onChange={(e) => setPrevisao(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setModo(null)}>Cancelar</Button>
            <Button size="sm" disabled={!previsao} onClick={() => void onAtualizar(t, { status: "andamento", data_entrega: previsao, respondido_em: new Date().toISOString() }, `✅ Aceitei a tarefa "${titulo}". Previsão de entrega: ${dataBR(previsao)}.`).then(() => setModo(null))}>
              Confirmar aceite
            </Button>
          </div>
        </div>
      )}
      {modo === "info" && (
        <div className="mt-3 space-y-2">
          <Textarea value={duvida} onChange={(e) => setDuvida(e.target.value)} placeholder="Quais informações você precisa para executar a tarefa?" rows={2} aria-label="Informações necessárias" />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setModo(null)}>Cancelar</Button>
            <Button size="sm" disabled={duvida.trim().length < 3} onClick={() => void onPerguntar(t, duvida.trim()).then(() => { setDuvida(""); setModo(null); })}>
              Enviar pergunta
            </Button>
          </div>
        </div>
      )}
      {modo === "recusar" && (
        <div className="mt-3 space-y-2">
          <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por que você está recusando? (obrigatório)" rows={2} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setModo(null)}>Cancelar</Button>
            <Button size="sm" variant="destructive" disabled={motivo.trim().length < 3} onClick={() => void onAtualizar(t, { status: "recusada", motivo_recusa: motivo.trim(), respondido_em: new Date().toISOString() }, `❌ Recusei a tarefa "${titulo}". Motivo: ${motivo.trim()}`)}>
              Confirmar recusa
            </Button>
          </div>
        </div>
      )}
      {souResp && t["status"] === "andamento" && (
        <Button size="sm" variant="outline" className="mt-3 w-full" onClick={() => void onAtualizar(t, { status: "concluida", concluido_em: new Date().toISOString() }, `🏁 Concluí a tarefa "${titulo}".`)}>
          <CheckCircle2 className="mr-1 h-4 w-4" /> Marcar como concluída
        </Button>
      )}
      <Dialog open={!!imagem} onOpenChange={(o) => { if (!o) setImagem(null); }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle className="truncate pr-6">{imagem?.nome}</DialogTitle></DialogHeader>
          {imagem && <img src={imagem.url} alt={imagem.nome} className="max-h-[75vh] w-full rounded object-contain" />}
          {imagem && <a href={imagem.url} download={imagem.nome} className="inline-flex items-center gap-1 self-end text-sm text-primary underline"><Download className="h-4 w-4" /> Baixar</a>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function NovaTarefa({ me, empresaId, usuarios, onCancel, onSaved, responsavelInicial, dataInicial }: {
  me: string; empresaId: string; usuarios: Row[]; onCancel: () => void; responsavelInicial?: string; dataInicial?: string | undefined;
  onSaved: (responsavel: string, titulo: string) => Promise<void>;
}) {
  const [titulo, setTitulo] = useState("");
  const [descricao, setDescricao] = useState("");
  const [resps, setResps] = useState<string[]>([responsavelInicial ?? me]);
  const [buscaResp, setBuscaResp] = useState("");
  const [abrirResp, setAbrirResp] = useState(false);
  const resp = resps.length === 1 ? resps[0]! : "";
  const nomeUsu = (id: string) => id === me ? "Eu mesmo" : String(pick(usuarios.find((u) => String(u["id"]) === id) ?? {}, ["nome"], "Usuário"));
  const opcoesResp = [{ id: me, nome: "Eu mesmo" }, ...usuarios.filter((u) => String(u["id"]) !== me).map((u) => ({ id: String(u["id"]), nome: String(pick(u, ["nome"], "Usuário")) })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))]
    .filter((o) => o.nome.toLowerCase().includes(buscaResp.toLowerCase()));
  const alternarResp = (id: string) => setResps((r) => r.includes(id) ? r.filter((x) => x !== id) : [...r, id]);
  const [entrega, setEntrega] = useState(dataInicial ?? "");
  const [prioridade, setPrioridade] = useState<Prioridade>("media");
  const [estimativa, setEstimativa] = useState("");
  const [planejada, setPlanejada] = useState(dataInicial ?? hoje());
  const [anexos, setAnexos] = useState<Anexo[]>([]);
  const [enviando, setEnviando] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const anexar = async (files: FileList) => {
    setEnviando(true);
    for (const original of Array.from(files)) {
      const file = await comprimirImagem(original, "chat");
      const path = `tarefas/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, "_")}`;
      const up = await supabase.storage.from("chat_media").upload(path, file, file.type ? { contentType: file.type } : undefined);
      if (up.error) { toast.error(up.error.message); continue; }
      const url = supabase.storage.from("chat_media").getPublicUrl(path).data.publicUrl;
      setAnexos((a) => [...a, { url, nome: file.name, tipo: file.type.startsWith("image/") ? "imagem" : "documento" }]);
    }
    setEnviando(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const salvar = async () => {
    if (!titulo.trim()) { toast.error("Informe o título da tarefa."); return; }
    if (!resps.length) { toast.error("Escolha ao menos um responsável."); return; }
    setEnviando(true);
    const linhas = resps.map((r) => ({
      empresa_id: empresaId, criado_por: me, responsavel_id: r, titulo: titulo.trim(),
      descricao: htmlParaTexto(descricao).trim() ? descricao : null, data_solicitacao: hoje(), data_entrega: entrega || null, anexos,
      status: r === me ? "andamento" : "aguardando",
      prioridade, estimativa_min: estimativa ? Math.max(1, Math.round(Number(estimativa))) : null,
      data_planejada: r === me ? planejada || null : null,
    }));
    const { error } = await tb().insert(linhas as never);
    setEnviando(false);
    if (error) { toast.error(error.message); return; }
    toast.success(resps.length > 1 ? `${resps.length} tarefas criadas.` : resp === me ? "Tarefa criada." : "Tarefa enviada. Aguardando aceite.");
    for (const r of resps) await onSaved(r, titulo.trim());
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="space-y-3 p-4">
          <div className="space-y-1"><Label>Título</Label><Input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="O que precisa ser feito?" /></div>
          <div className="space-y-1">
            <Label>Responsável</Label>
            <div className="flex flex-wrap gap-1">
              {resps.map((id) => (
                <span key={id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                  {nomeUsu(id)}
                  <button type="button" aria-label={`Remover ${nomeUsu(id)}`} onClick={() => alternarResp(id)}><X className="h-3 w-3" /></button>
                </span>
              ))}
            </div>
            <div className="rounded-md border">
              <div className="flex items-center gap-2 p-1">
                <Input value={buscaResp} onFocus={() => setAbrirResp(true)} onChange={(e) => { setBuscaResp(e.target.value); setAbrirResp(true); }} placeholder="Buscar pessoas…" className="h-8 border-0 shadow-none focus-visible:ring-0" />
                <Button type="button" size="sm" variant="ghost" onClick={() => setResps([me, ...usuarios.map((u) => String(u["id"])).filter((id) => id !== me)])}>Todos</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setAbrirResp((v) => !v)}>{abrirResp ? "Fechar" : "Escolher"}</Button>
              </div>
              {abrirResp && (
                <div className="max-h-48 overflow-y-auto border-t p-1">
                  {opcoesResp.map((o) => (
                    <button type="button" key={o.id} onClick={() => alternarResp(o.id)} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent">
                      <span className={cn("flex h-4 w-4 items-center justify-center rounded border", resps.includes(o.id) && "bg-primary text-primary-foreground")}>{resps.includes(o.id) && <Check className="h-3 w-3" />}</span>
                      {o.nome}
                    </button>
                  ))}
                  {!opcoesResp.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">Ninguém encontrado.</p>}
                </div>
              )}
            </div>
            <GruposTarefa me={me} empresaId={empresaId} selecionados={resps} onAplicar={(ids) => setResps((r) => [...new Set([...r, ...ids])])} />
            {resps.length > 1 && <p className="text-xs text-muted-foreground">Será criada uma tarefa separada para cada pessoa ({resps.length}).</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1"><Label>Solicitação</Label><Input type="date" value={hoje()} disabled /></div>
            <div className="space-y-1"><Label>Previsão de entrega</Label><Input type="date" value={entrega} min={hoje()} onChange={(e) => setEntrega(e.target.value)} /></div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label>Prioridade</Label>
              <Select value={prioridade} onValueChange={(v) => setPrioridade(v as Prioridade)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{[...PRIORIDADES].sort((a, b) => a.label.localeCompare(b.label, "pt-BR")).map((p) => <SelectItem key={p.v} value={p.v}>{p.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>Tempo (min)</Label><Input type="number" min={1} value={estimativa} onChange={(e) => setEstimativa(e.target.value)} placeholder="Opcional" /></div>
            <div className="space-y-1"><Label>Fazer em</Label><Input type="date" value={planejada} disabled={resp !== me} onChange={(e) => setPlanejada(e.target.value)} title="Deixe vazio para ir ao backlog" /></div>
          </div>
          <div className="space-y-1"><Label>Descrição</Label><TextoRico minHeight={140} value={descricao} onChange={setDescricao} /></div>
          <div className="space-y-1">
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => e.target.files?.length && void anexar(e.target.files)} />
            <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={enviando}><Paperclip className="mr-1 h-4 w-4" /> Anexar arquivos</Button>
            {anexos.map((a, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <FileText className="h-3 w-3" /><span className="flex-1 truncate">{a.nome}</span>
                <button type="button" aria-label="Remover anexo" onClick={() => setAnexos((x) => x.filter((_, j) => j !== i))}><X className="h-3 w-3" /></button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-border p-3">
        <Button variant="outline" size="sm" onClick={onCancel}>Cancelar</Button>
        <Button size="sm" onClick={() => void salvar()} disabled={enviando}>{enviando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{resps.length > 1 ? `Salvar (${resps.length} tarefas)` : "Salvar"}</Button>
      </div>
    </div>
  );
}

/** Grupos de pessoas (os mesmos grupos do Chat da equipe) para atribuir uma tarefa a todos de uma vez. */
function GruposTarefa({ me, empresaId, selecionados, onAplicar }: {
  me: string; empresaId: string; selecionados: string[]; onAplicar: (ids: string[]) => void;
}) {
  const qc = useQueryClient();
  const key = ["tarefas-grupos", me, empresaId];
  const { data: grupos = [] } = useQuery({
    queryKey: key, enabled: !!me && !!empresaId,
    queryFn: async () => {
      const { data: meus } = await consultaPorProcedure(supabase, "chat_interno_participantes", () => supabase.from("chat_interno_participantes")).select("canal_id").eq("usuario_id", me);
      const ids = ((meus ?? []) as Row[]).map((m) => String(m["canal_id"]));
      if (!ids.length) return [] as { id: string; nome: string; membros: string[] }[];
      const { data: canais } = await consultaPorProcedure(supabase, "chat_interno_canais", () => supabase.from("chat_interno_canais")).select("id,nome,tipo,empresa_id").in("id", ids).eq("tipo", "grupo");
      const lista = ((canais ?? []) as Row[]).filter((c) => !empresaId || String(c["empresa_id"]) === empresaId);
      if (!lista.length) return [];
      const { data: parts } = await consultaPorProcedure(supabase, "chat_interno_participantes", () => supabase.from("chat_interno_participantes")).select("canal_id,usuario_id").in("canal_id", lista.map((c) => String(c["id"])));
      return lista.map((c) => ({
        id: String(c["id"]), nome: String(c["nome"] ?? "Grupo"),
        membros: ((parts ?? []) as Row[]).filter((x) => String(x["canal_id"]) === String(c["id"])).map((x) => String(x["usuario_id"])),
      })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    },
  });
  const criar = async () => {
    if (selecionados.length < 2) { toast.info("Escolha ao menos duas pessoas acima para salvar como grupo."); return; }
    const nome = await perguntar({ title: "Novo grupo", description: `Salvar as ${selecionados.length} pessoas escolhidas como um grupo. Ele também aparece no Chat da equipe.`, placeholder: "Ex.: Equipe Suporte", confirmText: "Criar grupo" });
    if (!nome?.trim()) return;
    const id = crypto.randomUUID();
    const { error } = await supabase.from("chat_interno_canais").insert({ id, empresa_id: empresaId, tipo: "grupo", nome: nome.trim() });
    if (error) { toast.error(error.message); return; }
    const p = await supabase.from("chat_interno_participantes").insert([...new Set([me, ...selecionados])].map((u) => ({ canal_id: id, usuario_id: u })));
    if (p.error) { toast.error(p.error.message); return; }
    toast.success("Grupo criado.");
    void qc.invalidateQueries({ queryKey: key });
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-xs text-muted-foreground">Grupos:</span>
      {grupos.map((g) => (
        <Button key={g.id} type="button" size="sm" variant="outline" className="h-7 text-xs" title={`Adicionar ${g.membros.length} pessoas`}
          onClick={() => onAplicar(g.membros)}>{g.nome} ({g.membros.length})</Button>
      ))}
      <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => void criar()}><Plus className="mr-1 h-3 w-3" /> Salvar escolhidos como grupo</Button>
    </div>
  );
}
