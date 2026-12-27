import { abrirArquivo } from "@/components/layout/VisualizadorArquivo";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Loader2, LogOut, MessageSquare, Star } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { avaliacoesPendentes, CSAT_OPCOES, type AvaliacaoPortal } from "@/lib/csat";

export const Route = createFileRoute("/portal")({
  staticData: { sitemap: true },
  ssr: false,
  head: () => ({
    meta: [
      { title: "Portal do Cliente — ConectCon HUB" },
      { name: "description", content: "Acompanhe seus chamados e o histórico das suas conversas." },
      { property: "og:title", content: "Portal do Cliente — ConectCon HUB" },
      { property: "og:description", content: "Acompanhe seus chamados e o histórico das suas conversas." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Portal,
});

type Cliente = { id: string; nome: string | null; telefone: string };
type Chamado = { id: string; status: string | null; dt_ultimo_whatsapp: string | null; etapa: string | null };
type Msg = {
  id: string; mensagem: string | null; remetente_tipo: string | null;
  url_midia: string | null; tipo_midia: string | null; nome_arquivo: string | null; created_at: string | null;
};

const KEY = "atendeai-portal";
const rpc = supabase.rpc.bind(supabase) as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const dataHora = (v: string | null) => (v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

function Portal() {
  const [cliente, setCliente] = useState<Cliente | null>(null);
  useEffect(() => {
    const s = sessionStorage.getItem(KEY);
    if (s) setCliente(JSON.parse(s) as Cliente);
  }, []);
  const entrar = (c: Cliente) => { sessionStorage.setItem(KEY, JSON.stringify(c)); setCliente(c); };
  const sair = () => { sessionStorage.removeItem(KEY); setCliente(null); };

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <span className="font-semibold text-primary">ConectCon HUB · Portal do Cliente</span>
          {cliente && <Button variant="ghost" size="sm" onClick={sair}><LogOut className="mr-1 h-4 w-4" /> Sair</Button>}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8">
        {cliente ? <Painel cliente={cliente} /> : <Login onEntrar={entrar} />}
      </main>
    </div>
  );
}

function Login({ onEntrar }: { onEntrar: (c: Cliente) => void }) {
  const [tel, setTel] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  // Link enviado pelo atendente: /portal?tel=11999999999 já entra direto.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tel");
    if (t) { setTel(t); void entrarCom(t); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    await entrarCom(tel);
  }
  async function entrarCom(tel: string) {
    setErro("");
    if (tel.replace(/\D/g, "").length < 10) { setErro("Informe o telefone com DDD."); return; }
    setCarregando(true);
    const { data, error } = await rpc("portal_login", { p_telefone: tel });
    setCarregando(false);
    if (error) { setErro("Não foi possível entrar agora. Tente novamente."); return; }
    const p = data as { id: string; nome: string | null } | null;
    if (!p?.id) { setErro("Telefone não encontrado."); return; }
    onEntrar({ id: String(p.id), nome: p.nome, telefone: tel });
  }
  return (
    <Card className="mx-auto max-w-sm">
      <CardHeader><h1 className="text-2xl font-semibold leading-none tracking-tight text-foreground">Acompanhe seus chamados</h1></CardHeader>
      <CardContent>
        <form onSubmit={enviar} className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="tel">Telefone (com DDD)</Label>
            <Input id="tel" inputMode="tel" placeholder="(11) 99999-9999" value={tel} onChange={(e) => setTel(e.target.value)} />
          </div>
          {erro && <p className="text-sm text-destructive">{erro}</p>}
          <Button type="submit" className="w-full" disabled={carregando}>
            {carregando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Entrar
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Painel({ cliente }: { cliente: Cliente }) {
  const [aberto, setAberto] = useState<Chamado | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal-chamados", cliente.id],
    queryFn: async () => {
      const r = await rpc("portal_chamados", { p_telefone: cliente.telefone });
      if (r.error) throw new Error(r.error.message);
      return (r.data ?? []) as Chamado[];
    },
  });
  // Avaliações: sem o script no banco a consulta falha e a área simplesmente não aparece.
  const { data: avaliacoes } = useQuery({
    queryKey: ["portal-avaliacoes", cliente.id],
    queryFn: async () => {
      const r = await rpc("portal_avaliacoes", { p_telefone: cliente.telefone });
      return r.error ? [] : ((r.data ?? []) as AvaliacaoPortal[]);
    },
  });
  const pendentes = avaliacoesPendentes(avaliacoes ?? [], new Date());
  const notas = new Map((avaliacoes ?? []).map((a) => [a.id, a]));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Meus Chamados</h1>
        {cliente.nome && <p className="text-sm text-muted-foreground">Olá, {cliente.nome}</p>}
      </div>
      {pendentes.length > 0 && (
        <section aria-labelledby="portal-avaliar" className="space-y-3">
          <div>
            <h2 id="portal-avaliar" className="text-lg font-semibold text-foreground">Avalie seu atendimento</h2>
            <p className="text-sm text-muted-foreground">Sua opinião ajuda a melhorar o nosso atendimento. Leva poucos segundos.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {pendentes.map((a) => <AvaliarCartao key={a.id} avaliacao={a} cliente={cliente} />)}
          </div>
        </section>
      )}
      {isLoading && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
      {error && <p className="text-sm text-destructive">Não foi possível carregar seus chamados.</p>}
      {data && data.length === 0 && <p className="text-muted-foreground">Você ainda não tem chamados.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {data?.map((c) => (
          <button key={c.id} type="button" onClick={() => setAberto(c)} className="text-left">
            <Card className="transition-colors hover:border-primary">
              <CardContent className="space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="outline">{c.status || "Sem status"}</Badge>
                  <MessageSquare className="h-4 w-4 text-muted-foreground" />
                </div>
                <p className="font-medium text-foreground">{c.etapa || "Etapa não definida"}</p>
                {notas.get(c.id)?.protocolo && <p className="text-xs text-muted-foreground">Protocolo {notas.get(c.id)?.protocolo}</p>}
                {notas.has(c.id) && <NotaLinha nota={notas.get(c.id)?.nota ?? null} />}
                <p className="text-xs text-muted-foreground">Último contato: {dataHora(c.dt_ultimo_whatsapp)}</p>
              </CardContent>
            </Card>
          </button>
        ))}
      </div>
      <Historico chamado={aberto} telefone={cliente.telefone} onClose={() => setAberto(null)} />
    </div>
  );
}

/** Nota já dada (estrelas) ou aviso de que o protocolo encerrado ainda aguarda avaliação. */
function NotaLinha({ nota }: { nota: number | null }) {
  if (nota === null) return <p className="text-xs text-muted-foreground">Aguardando sua avaliação</p>;
  return (
    <p className="flex items-center gap-0.5" role="img" aria-label={`Sua avaliação: ${nota} de 5`}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} aria-hidden className={cn("h-3.5 w-3.5", i <= nota ? "fill-warning text-warning" : "text-muted-foreground/40")} />)}
    </p>
  );
}

function AvaliarCartao({ avaliacao, cliente }: { avaliacao: AvaliacaoPortal; cliente: Cliente }) {
  const qc = useQueryClient();
  const [nota, setNota] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<{ erro: boolean; texto: string } | null>(null);
  const rotulo = (n: number) => (CSAT_OPCOES[n - 1] ?? "").replace(/^[\d\s⭐]+/, "");
  async function enviar() {
    if (!nota || enviando) return;
    setEnviando(true);
    setAviso(null);
    const r = await rpc("portal_avaliar", { p_telefone: cliente.telefone, p_atendimento: avaliacao.id, p_nota: nota });
    setEnviando(false);
    if (r.error) { setAviso({ erro: true, texto: "Não foi possível registrar sua avaliação agora. Tente novamente." }); return; }
    const ok = (r.data as { ok?: boolean } | null)?.ok === true;
    setAviso({ erro: false, texto: ok ? "Obrigado! Sua avaliação foi registrada." : "Este atendimento já foi avaliado. Obrigado!" });
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["portal-avaliacoes", cliente.id] }),
      qc.invalidateQueries({ queryKey: ["portal-msgs", avaliacao.id] }),
    ]);
  }
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="min-w-0">
          <p className="truncate font-medium text-foreground">{avaliacao.protocolo ? `Protocolo ${avaliacao.protocolo}` : "Atendimento encerrado"}</p>
          <p className="text-xs text-muted-foreground">Encerrado em {dataHora(avaliacao.encerrado_em)}</p>
        </div>
        <div role="group" aria-label="Escolha uma nota de 1 a 5" className="flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-pressed={nota === n} aria-label={`Nota ${n} — ${rotulo(n)}`} disabled={enviando}
              onClick={() => setNota(n)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md outline-hidden transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50">
              <Star aria-hidden className={cn("h-7 w-7", n <= nota ? "fill-warning text-warning" : "text-muted-foreground/50")} />
            </button>
          ))}
        </div>
        <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite">{nota ? `${nota} de 5 — ${rotulo(nota)}` : "Toque em uma estrela"}</p>
        {aviso && <p role="status" className={cn("text-sm", aviso.erro ? "text-destructive" : "text-foreground")}>{aviso.texto}</p>}
        <Button type="button" className="w-full" disabled={!nota || enviando} onClick={() => void enviar()}>
          {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Enviar avaliação
        </Button>
      </CardContent>
    </Card>
  );
}

function Historico({ chamado, telefone, onClose }: { chamado: Chamado | null; telefone: string; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["portal-msgs", chamado?.id],
    enabled: !!chamado,
    queryFn: async () => {
      const r = await rpc("portal_mensagens", { p_telefone: telefone, p_atendimento: chamado!.id });
      if (r.error) throw new Error(r.error.message);
      return (r.data ?? []) as Msg[];
    },
  });
  return (
    <Dialog open={!!chamado} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{chamado?.etapa || "Histórico do chamado"}</DialogTitle></DialogHeader>
        <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {isLoading && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
          {data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma mensagem.</p>}
          {data?.map((m) => {
            const cli = (m.remetente_tipo ?? "").toLowerCase() === "cliente";
            const url = m.url_midia;
            return (
              <div key={m.id} className={cn("flex", cli ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[80%] rounded-lg px-3 py-2 text-sm", cli ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
                  {url && m.tipo_midia === "imagem" && <img onClick={() => abrirArquivo({ url, titulo: m.nome_arquivo || "Imagem", tipo: "image/*" })} src={url} alt={m.nome_arquivo ? `Imagem enviada: ${m.nome_arquivo}` : "Imagem enviada na conversa do chamado"} className="mb-1 max-h-60 rounded" />}
                  {url && m.tipo_midia === "audio" && <audio controls src={url} className="mb-1 max-w-full" />}
                  {url && m.tipo_midia === "video" && <video controls src={url} className="mb-1 max-h-60 rounded" />}
                  {url && m.tipo_midia === "documento" && (
                    <button type="button" onClick={() => abrirArquivo({ url, titulo: m.nome_arquivo || "Documento", nome: m.nome_arquivo || undefined })} className="mb-1 flex items-center gap-1 text-left underline">
                      <FileText className="h-4 w-4" /> {m.nome_arquivo || "Documento"}
                    </button>
                  )}
                  {m.mensagem && !(url && m.mensagem === m.nome_arquivo) && <p className="whitespace-pre-wrap break-words">{m.mensagem}</p>}
                  <p className="mt-1 text-right text-[10px] opacity-70">{dataHora(m.created_at)}</p>
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-center text-xs text-muted-foreground">Somente leitura.</p>
      </DialogContent>
    </Dialog>
  );
}
