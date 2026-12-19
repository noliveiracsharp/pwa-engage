import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Send, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ehImagem, opcoesRapidas, partesMensagem, respostaDaOpcao } from "@/lib/widget-chat";

export const Route = createFileRoute("/widget/$instanciaId")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Chat de atendimento — ConectCon HUB" },
      { name: "description", content: "Converse com nossa equipe de atendimento em tempo real." },
      { property: "og:title", content: "Chat de atendimento — ConectCon HUB" },
      { property: "og:description", content: "Converse com nossa equipe de atendimento em tempo real." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: WidgetPage,
});

type Cfg = { titulo?: string; boas_vindas?: string; cor?: string; pedir_telefone?: boolean; robo?: boolean };
type Msg = { id: string; mensagem: string | null; from_me: boolean; created_at: string; tipo?: string | null; midia_url?: string | null };
type Entrega = "ok" | "encerrada" | "limite" | "falha";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);

function WidgetPage() {
  const { instanciaId } = Route.useParams();
  const chave = `atendeai-widget-${instanciaId}`;
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [erro, setErro] = useState("");
  const [sessao, setSessao] = useState("");
  const [atId, setAtId] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [texto, setTexto] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  // Uma mensagem por vez: evita duas respostas do robô para a mesma pergunta.
  const [ocupado, setOcupado] = useState(false);
  const [encerrada, setEncerrada] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const salvo = JSON.parse(localStorage.getItem(chave) || "{}") as { sessao?: string; at?: string };
    const s = salvo.sessao || `${crypto.randomUUID()}-${crypto.randomUUID()}`;
    setSessao(s);
    if (salvo.at) setAtId(salvo.at);
    localStorage.setItem(chave, JSON.stringify({ ...salvo, sessao: s }));
    void rpc("widget_config_publica", { p_instancia: instanciaId }).then(({ data, error }: { data: { config: Cfg } | null; error: unknown }) => {
      if (error || !data) setErro("Chat indisponível no momento.");
      else setCfg(data.config ?? {});
    });
  }, [chave, instanciaId]);

  // Conversa em exibição: impede que uma leitura atrasada da conversa anterior volte para a tela.
  const conversaRef = useRef("");
  useEffect(() => { conversaRef.current = atId; }, [atId]);
  const recarregar = useCallback(async () => {
    const at = conversaRef.current;
    if (!at || !sessao) return;
    const [{ data }, st] = await Promise.all([
      rpc("widget_mensagens", { p_sessao: sessao, p_atendimento: at }),
      // Banco sem a função de situação: segue como conversa aberta.
      rpc("widget_status", { p_sessao: sessao, p_atendimento: at }).then((r: { data: { encerrada?: boolean } | null }) => r.data, () => null),
    ]);
    if (conversaRef.current !== at) return;
    if (data) setMsgs(data as Msg[]);
    if (st?.encerrada) setEncerrada(true);
  }, [sessao]);

  useEffect(() => {
    if (!atId || !sessao) return;
    void recarregar();
    const t = setInterval(() => void recarregar(), 3000);
    return () => clearInterval(t);
  }, [atId, sessao, recarregar]);

  useEffect(() => { fim.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs.length, ocupado]);

  /** Entrega a mensagem ao servidor (que aciona a triagem automática, quando ligada). */
  async function entregar(at: string, t: string): Promise<Entrega> {
    try {
      const res = await fetch("/api/public/widget-mensagem", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessao, atendimento: at, texto: t }),
      });
      if (res.status === 429) return "limite";
      if (res.status === 404) return "encerrada";
      if (res.ok) {
        const j = (await res.json().catch(() => ({}))) as { encerrada?: boolean };
        return j.encerrada ? "encerrada" : "ok";
      }
    } catch { /* sem resposta do servidor: segue pelo envio direto abaixo */ }
    if (!t) return "ok";
    const { error } = await rpc("widget_enviar", { p_sessao: sessao, p_atendimento: at, p_texto: t });
    if (!error) return "ok";
    const motivo = String((error as { message?: string }).message ?? "");
    return /encerrada/i.test(motivo) ? "encerrada" : /Muitas mensagens/i.test(motivo) ? "limite" : "falha";
  }

  // Identificação automática (usuário logado no site): via URL ou window.AtendeAI.identify
  const [ident, setIdent] = useState<{ nome: string; telefone: string; email: string } | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const d = { nome: p.get("nome") || "", telefone: p.get("telefone") || "", email: p.get("email") || "" };
    if (d.nome) setIdent(d);
    if (d.nome) setNome(d.nome);
    if (d.email) setEmail(d.email);
    if (d.telefone) setTelefone(d.telefone);
    const onMsg = (e: MessageEvent) => {
      const m = e.data as { tipo?: string; dados?: { nome?: string; telefone?: string; email?: string } };
      if (m?.tipo === "atendeai-identificar" && m.dados?.nome) setIdent({ nome: m.dados.nome, telefone: m.dados.telefone || "", email: m.dados.email || "" });
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const autoRef = useRef(false);
  useEffect(() => {
    if (!ident || !cfg || !sessao || atId || autoRef.current) return;
    if (!ident.telefone && !ident.email) return;
    autoRef.current = true;
    void abrir(ident.nome, ident.telefone, ident.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ident, cfg, sessao, atId]);

  async function abrir(n: string, tel: string, mail: string) {
    const { data, error } = await rpc("widget_iniciar", { p_instancia: instanciaId, p_sessao: sessao, p_nome: n, p_telefone: tel });
    if (error) { setErro("Não foi possível iniciar a conversa."); return; }
    const at = String(data);
    setErro("");
    setEncerrada(false);
    setMsgs([]);
    conversaRef.current = at;
    setAtId(at);
    localStorage.setItem(chave, JSON.stringify({ sessao, at }));
    // Registra o contato e, com a triagem ligada, já traz a primeira mensagem do fluxo.
    setOcupado(true);
    await entregar(at, mail ? `Contato: ${n} · E-mail: ${mail}${tel ? ` · Tel: ${tel}` : ""}` : "");
    setOcupado(false);
    await recarregar();
  }

  function novaConversa() {
    localStorage.setItem(chave, JSON.stringify({ sessao }));
    conversaRef.current = "";
    setMsgs([]);
    setEncerrada(false);
    setErro("");
    // Visitante já identificado pelo site abre a nova conversa sem preencher de novo.
    autoRef.current = false;
    setAtId("");
  }

  async function iniciar(e: React.FormEvent) {
    e.preventDefault();
    const pedeTel = cfg?.pedir_telefone !== false;
    if (!nome.trim() || !/^\S+@\S+\.\S+$/.test(email.trim()) || (pedeTel && telefone.replace(/\D/g, "").length < 10)) {
      setErro("Preencha nome, e-mail válido" + (pedeTel ? " e telefone com DDD." : "."));
      return;
    }
    await abrir(nome.trim(), telefone, email.trim());
  }

  async function mandar(bruto: string) {
    const t = bruto.trim();
    if (!t || ocupado || !atId) return;
    const tmp = `tmp-${Date.now()}`;
    setTexto("");
    setErro("");
    setOcupado(true);
    setMsgs((m) => [...m, { id: tmp, mensagem: t, from_me: false, created_at: new Date().toISOString() }]);
    const r = await entregar(atId, t);
    setOcupado(false);
    if (r !== "ok") {
      // Nada foi entregue: devolve o texto ao campo para o visitante não perder o que escreveu.
      setMsgs((m) => m.filter((x) => x.id !== tmp));
      setTexto(t);
      if (r === "encerrada") setEncerrada(true);
      else setErro(r === "limite" ? "Muitas mensagens em pouco tempo. Aguarde um instante e tente de novo." : "Não foi possível enviar. Tente novamente.");
      return;
    }
    await recarregar();
  }

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    void mandar(texto);
  }

  const ultima = msgs.at(-1);
  const rapidas = !ocupado && !encerrada && ultima?.from_me ? opcoesRapidas(ultima.mensagem) : [];

  const cor = cfg?.cor || "#0ea5e9";
  const corTexto = textoContraste(cor);
  const marca = { background: cor, color: corTexto };
  const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const campo = "w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30";

  return (
    <div className="flex h-screen flex-col bg-background text-foreground antialiased">
      <header className="flex items-center gap-3 px-4 py-3.5 shadow-sm" style={marca}>
        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base font-bold" style={{ background: "rgba(255,255,255,.22)" }}>
          {(cfg?.titulo || "F").charAt(0).toUpperCase()}
          <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 bg-success" style={{ borderColor: cor }} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold leading-tight">{cfg?.titulo || "Fale conosco"}</p>
          <p className="text-xs" style={{ opacity: 0.85 }}>Online · respondemos o mais rápido possível</p>
        </div>
        <button aria-label="Fechar" className="rounded-full p-1.5 transition hover:bg-black/10" onClick={() => window.parent.postMessage("atendeai-widget-fechar", "*")}>
          <X className="h-5 w-5" />
        </button>
      </header>

      {!cfg && !erro ? (
        <p className="m-auto text-sm text-muted-foreground">Carregando…</p>
      ) : !atId ? (
        <form onSubmit={iniciar} className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="rounded-2xl rounded-tl-sm border border-border bg-card p-3.5 text-sm text-card-foreground shadow-sm">
            {cfg?.boas_vindas || "Olá! Como podemos ajudar?"}
          </div>
          <p className="mt-2 text-xs font-medium text-muted-foreground">Para começar, informe seus dados:</p>
          <input className={campo} aria-label="Seu nome" autoComplete="name" placeholder="Seu nome" value={nome} onChange={(e) => setNome(e.target.value)} />
          <input className={campo} type="email" aria-label="Seu e-mail" autoComplete="email" placeholder="Seu e-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
          {cfg?.pedir_telefone !== false && (
            <input className={campo} inputMode="tel" aria-label="WhatsApp com DDD" autoComplete="tel" placeholder="WhatsApp com DDD" value={telefone} onChange={(e) => setTelefone(e.target.value)} />
          )}
          {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
          <button type="submit" className="mt-1 rounded-xl px-3 py-2.5 text-sm font-semibold shadow-sm transition hover:opacity-90 disabled:opacity-50" style={marca} disabled={!cfg}>
            Iniciar conversa
          </button>
        </form>
      ) : (
        <>
          <div role="log" aria-live="polite" aria-label="Mensagens da conversa" className="flex-1 space-y-3 overflow-y-auto bg-muted/40 p-4">
            <div className="flex justify-start">
              <p className="max-w-[80%] rounded-2xl rounded-tl-sm border border-border bg-card px-3.5 py-2.5 text-sm text-card-foreground shadow-sm">
                {cfg?.boas_vindas || "Olá! Como podemos ajudar?"}
              </p>
            </div>
            {msgs.map((m) => (
              <div key={m.id} className={`flex flex-col ${m.from_me ? "items-start" : "items-end"}`}>
                <div
                  className={`max-w-[80%] whitespace-pre-wrap break-words px-3.5 py-2.5 text-sm shadow-sm ${m.from_me ? "rounded-2xl rounded-tl-sm border border-border bg-card text-card-foreground" : "rounded-2xl rounded-tr-sm"}`}
                  style={m.from_me ? undefined : marca}
                >
                  {m.midia_url && /^https?:\/\//.test(m.midia_url) && (
                    ehImagem(m.tipo, m.midia_url)
                      ? <a href={m.midia_url} target="_blank" rel="noopener noreferrer"><img src={m.midia_url} alt="Imagem enviada" loading="lazy" className="mb-1.5 max-h-56 w-full rounded-lg object-cover" /></a>
                      : <a href={m.midia_url} target="_blank" rel="noopener noreferrer" className="mb-1 block font-medium underline underline-offset-2">Abrir arquivo</a>
                  )}
                  {partesMensagem(m.mensagem).map((parte, i) => parte.tipo === "link"
                    ? <a key={i} href={parte.valor} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2">{parte.valor}</a>
                    : <span key={i}>{parte.valor}</span>)}
                </div>
                <span className="mt-1 px-1 text-[10px] text-muted-foreground">{hora(m.created_at)}</span>
              </div>
            ))}
            {ocupado && cfg?.robo && (
              <div className="flex justify-start">
                <p className="rounded-2xl rounded-tl-sm border border-border bg-card px-3.5 py-2.5 text-sm text-muted-foreground shadow-sm">Digitando…</p>
              </div>
            )}
            {rapidas.length > 0 && (
              <div role="group" aria-label="Respostas rápidas" className="flex flex-wrap gap-2 pt-1">
                {rapidas.map((o) => (
                  <button
                    key={o.numero}
                    type="button"
                    onClick={() => void mandar(respostaDaOpcao(o))}
                    className="min-h-11 max-w-full rounded-full border border-border bg-card px-4 py-2 text-left text-sm font-medium text-card-foreground shadow-sm transition hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {o.rotulo}
                  </button>
                ))}
              </div>
            )}
            <div ref={fim} />
          </div>
          {encerrada ? (
            <div className="space-y-2 border-t border-border bg-background p-3 text-center">
              <p role="status" className="text-sm text-muted-foreground">Esta conversa foi encerrada.</p>
              <button type="button" onClick={novaConversa} className="min-h-11 w-full rounded-xl px-3 py-2.5 text-sm font-semibold shadow-sm transition hover:opacity-90" style={marca}>
                Iniciar nova conversa
              </button>
            </div>
          ) : (
            <form onSubmit={enviar} className="border-t border-border bg-background p-3">
              {erro && <p role="alert" className="mb-2 text-sm text-destructive">{erro}</p>}
              <div className="flex items-center gap-2">
                <input className={`${campo} rounded-full`} aria-label="Sua mensagem" placeholder="Digite sua mensagem…" value={texto} onChange={(e) => setTexto(e.target.value)} />
                <button type="submit" aria-label="Enviar" disabled={!texto.trim() || ocupado} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-sm transition hover:opacity-90 disabled:opacity-40" style={marca}>
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}

/** Retorna texto claro ou escuro conforme a luminância da cor da marca. */
function textoContraste(hex: string) {
  const h = hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(h)) return "#ffffff";
  const [r = 1, g = 1, b = 1] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? "#0f172a" : "#ffffff";
}
