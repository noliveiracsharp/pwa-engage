import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Settings } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";

type Gestor = { id: string; nome: string; email: string; telefone: string };
type Config = { whatsapp: boolean; email: boolean; todos: boolean; destinatarios: string[] };
type Resposta = Config & { despacho_disponivel: boolean; recuperacao_disponivel: boolean; gestores: Gestor[]; envios: { canal: string; status: string; quantidade: number }[] };
const rpc = (nome: string, args: Record<string, unknown>) => supabase.rpc(nome as never, args as never);
const erro = (e: unknown) => {
  const x = e as { code?: string; message?: string };
  return x?.code === "PGRST202" || x?.code === "42883" ? "Instale a atualização de avisos da Carteira para configurar os envios." : x?.message || "Não foi possível salvar a configuração.";
};

export function CarteiraAvisosConfig({ empresaId }: { empresaId: string }) {
  const [open, setOpen] = useState(false);
  return <><Button variant="outline" size="sm" onClick={() => setOpen(true)}><Settings className="mr-1 size-4" />Avisos de demandas</Button>
    <Sheet open={open} onOpenChange={setOpen}><SheetContent className="flex flex-col">
      <SheetHeader><SheetTitle>Avisos de demandas</SheetTitle><SheetDescription>Notifique os gestores comerciais desta empresa quando uma nova demanda chegar.</SheetDescription></SheetHeader>
      {open && <Formulario key={empresaId} empresaId={empresaId} fechar={() => setOpen(false)} />}
    </SheetContent></Sheet></>;
}
function Formulario({ empresaId, fechar }: { empresaId: string; fechar: () => void }) {
  const [draft, setDraft] = useState<Config | null>(null);
  const [busca, setBusca] = useState("");
  const [salvando, setSalvando] = useState(false);
  const q = useQuery({ queryKey: ["carteira", "avisos-config", empresaId], retry: false, queryFn: async () => {
    const { data, error } = await rpc("fn_carteira_avisos_config", { p_empresa_id: empresaId });
    if (error) throw error;
    return data as unknown as Resposta;
  } });
  const c = draft ?? q.data;
  const salvar = async () => {
    if (!c) return;
    if ((c.email || c.whatsapp) && !c.todos && !c.destinatarios.length) { toast.error("Selecione ao menos um gestor comercial."); return; }
    setSalvando(true);
    const { error } = await rpc("fn_carteira_avisos_salvar", { p_empresa_id: empresaId, p_whatsapp: c.whatsapp, p_email: c.email, p_todos: c.todos, p_destinatarios: c.destinatarios });
    setSalvando(false);
    if (error) { toast.error(erro(error)); return; }
    await q.refetch();
    toast.success("Avisos de demandas configurados."); fechar();
  };
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Carregando configuração…</p>;
  if (q.isError || !c) return <p role="alert" className="text-sm text-destructive">{erro(q.error)}</p>;
  const gestores = [...(q.data?.gestores ?? [])].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).filter((g) => `${g.nome} ${g.email}`.toLocaleLowerCase("pt-BR").includes(busca.toLocaleLowerCase("pt-BR")));
  return <>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto py-4">
      {q.data?.despacho_disponivel === false && <p role="alert" className="text-sm text-destructive">O envio automático precisa da extensão pg_net no seu banco. Ative-a antes de ligar os avisos.</p>}
      {q.data?.recuperacao_disponivel === false && <p role="alert" className="text-sm text-warning-foreground dark:text-warning">Ative pg_cron no banco para recuperar chamadas pendentes do motor; envios sem confirmação não serão repetidos.</p>}
      <p className="text-sm text-muted-foreground">Os canais começam desligados. A configuração vale para novas demandas, sem reenviar as antigas. O e-mail usa o remetente comercial já configurado em Empresas → E-mail.</p>
      {([['whatsapp', 'Enviar por WhatsApp'], ['email', 'Enviar por e-mail'], ['todos', 'Todos os gestores comerciais']] as const).map(([key, label]) => <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><Label htmlFor={`carteira_${key}`}>{label}</Label><Switch id={`carteira_${key}`} checked={c[key]} disabled={salvando} onCheckedChange={(v) => setDraft({ ...c, [key]: v })} /></div>)}
      <p className="text-xs text-muted-foreground">Somente gestores ativos desta empresa com acesso às Ofertas, incluindo Master. Cada canal é independente; a demanda permanece salva mesmo se um aviso falhar.</p>
      {!c.todos && <div className="space-y-3"><Label htmlFor="carteira_gestores_busca">Buscar gestor</Label><Input id="carteira_gestores_busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou e-mail" /></div>}
      <ul className="space-y-3">{gestores.map((g) => <li key={g.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border p-3">
        <div className="min-w-0"><Label htmlFor={`gestor_${g.id}`} className="break-words">{g.nome}</Label><p className="break-all text-xs text-muted-foreground">{g.email || "Sem e-mail"}</p><p className="text-xs text-muted-foreground">{g.telefone || "Sem WhatsApp"}</p></div>
        <Switch id={`gestor_${g.id}`} checked={c.todos || c.destinatarios.includes(g.id)} disabled={c.todos || salvando} onCheckedChange={(v) => setDraft({ ...c, destinatarios: v ? [...c.destinatarios, g.id] : c.destinatarios.filter((id) => id !== g.id) })} />
      </li>)}</ul>
      {!gestores.length && <p className="text-sm text-muted-foreground">Nenhum gestor comercial encontrado.</p>}
      {!!q.data?.envios?.length && <div className="space-y-1"><h3 className="text-sm font-medium">Situação dos avisos</h3>{q.data.envios.map((e) => <p key={`${e.canal}:${e.status}`} className="text-xs text-muted-foreground">{e.canal === "email" ? "E-mail" : "WhatsApp"} · {({ pendente: "Aguardando envio", enviando: "Em envio", aceito: "Aceito pelo serviço", falhou: "Falhou", incerto: "Sem confirmação — não reenviado", cancelado: "Cancelado pela configuração" } as Record<string, string>)[e.status] ?? e.status}: {e.quantidade}</p>)}</div>}
    </div>
    <div className="flex shrink-0 justify-end gap-2 border-t pt-4"><Button variant="outline" disabled={salvando} onClick={fechar}>Cancelar</Button><Button disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar"}</Button></div>
  </>;
}
