import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Loader2, Play, RotateCw, ServerCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { AvisoSimulacao, RelatorioDiagnostico } from "@/components/agentes/RelatorioDiagnostico";
import { despacharComandoAgente } from "@/lib/agentes.functions";
import {
  estadoServico, lerAcoesAutocura, lerResultadoDiagnostico, MENSAGEM_FALHA_PUBLICA, mensagemMotivoPublico, reinicioEmAndamento,
  type AcaoAutocura, type ResultadoDiagnostico, type SaudeDiagnostico,
} from "@/lib/agentes";
import { rpcAgente } from "@/lib/agentes-painel";

export const Route = createFileRoute("/diagnostico/$token")({
  staticData: { sitemap: false },
  ssr: false,
  head: () => ({
    meta: [
      { title: "Diagnóstico do servidor — ConectCon HUB" },
      { name: "description", content: "Verifique o servidor do condomínio e envie o resultado para a equipe de suporte." },
      { property: "og:title", content: "Diagnóstico do servidor — ConectCon HUB" },
      { property: "og:description", content: "Verificação rápida do servidor do condomínio, enviada direto ao suporte." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: DiagnosticoPublico,
});

type Dados = {
  status: string; simulado: boolean; saude: SaudeDiagnostico | null; resultado: ResultadoDiagnostico | null; acoes: AcaoAutocura[];
  mensagemErro: string; agente: string; agenteOnline: boolean; restauraveis: string[]; marca: string; logo: string; concluidoEm: string;
};
const s = (v: unknown) => (typeof v === "string" ? v : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ler(bruto: unknown): Dados | null {
  const d = (bruto ?? {}) as Record<string, unknown>;
  if (d["encontrado"] !== true) return null;
  const disp = (d["dispositivo"] ?? {}) as Record<string, unknown>;
  const marca = (d["marca"] ?? {}) as Record<string, unknown>;
  const saude = s(d["resumo_saude"]);
  return {
    status: s(d["status"]), simulado: d["simulado"] === true,
    saude: saude === "saudavel" || saude === "atencao" || saude === "critico" ? saude : null,
    resultado: s(d["status"]) === "concluido" ? lerResultadoDiagnostico(d["resultado"]) : null,
    acoes: lerAcoesAutocura(d["acoes_autocura"]), mensagemErro: s(d["mensagem_erro"]),
    agente: s(disp["nome"]), agenteOnline: disp["status"] === "online",
    restauraveis: Array.isArray(d["servicos_restauraveis"]) ? d["servicos_restauraveis"].filter((x): x is string => typeof x === "string") : [],
    marca: s(marca["nome"]), logo: s(marca["logo"]), concluidoEm: s(d["concluido_em"]),
  };
}

const emAndamento = (d: Dados) => d.status === "executando" || d.acoes.some((a) => a.status === "pendente" || a.status === "enviado");

function DiagnosticoPublico() {
  const { token } = Route.useParams();
  const despachar = useServerFn(despacharComandoAgente);
  const [d, setD] = useState<Dados | null>(null);
  const [fase, setFase] = useState<"carregando" | "pronto" | "invalido" | "falha">("carregando");
  const [ocupado, setOcupado] = useState("");
  const [aviso, setAviso] = useState("");
  const vivo = useRef(true);

  const carregar = useCallback(async () => {
    if (!UUID.test(token)) { setFase("invalido"); return; }
    const { data, error } = await rpcAgente("obter_diagnostico_publico", { p_token: token });
    if (!vivo.current) return;
    if (error) { setFase((f) => (f === "pronto" ? f : "falha")); return; }
    const lido = ler(data);
    if (!lido) { setD(null); setFase("invalido"); return; }
    setD(lido); setFase("pronto");
  }, [token]);

  useEffect(() => { vivo.current = true; void carregar(); return () => { vivo.current = false; }; }, [carregar]);

  // Enquanto o servidor trabalha, a página confere o andamento a cada 3 segundos.
  const andando = !!d && emAndamento(d);
  useEffect(() => {
    if (!andando) return;
    const t = setInterval(() => void carregar(), 3000);
    return () => clearInterval(t);
  }, [andando, carregar]);

  async function pedir(fn: string, args: Record<string, unknown>, chave: string) {
    if (ocupado) return;
    setOcupado(chave); setAviso("");
    try {
      const { data, error } = await rpcAgente(fn, args);
      const r = (data ?? {}) as { ok?: boolean; motivo?: string; comando_id?: string | null };
      if (error || !r.ok) { setAviso(mensagemMotivoPublico(error ? "" : s(r.motivo))); return; }
      if (r.comando_id) {
        const envio = await despachar({ data: { comandoId: r.comando_id } });
        if (!envio.ok && envio.erro !== "nao_encontrado") setAviso(MENSAGEM_FALHA_PUBLICA);
      }
    } catch {
      setAviso(MENSAGEM_FALHA_PUBLICA);
    } finally {
      await carregar();
      if (vivo.current) setOcupado("");
    }
  }

  const iniciar = () => pedir("iniciar_diagnostico_publico", { p_token: token }, "iniciar");
  async function restaurar(servico: string, apelido: string) {
    const ok = await confirmar({
      title: `Restaurar ${apelido}?`, confirmText: "Restaurar",
      description: d?.simulado ? "Este é um teste em modo simulação: nada será alterado no servidor." : "O serviço será reiniciado agora no servidor do condomínio e pode ficar indisponível por alguns instantes.",
    });
    if (ok) await pedir("solicitar_autocura_publica", { p_token: token, p_servico: servico }, servico);
  }

  if (fase === "carregando") return <div className="grid min-h-dvh place-items-center"><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Carregando" /></div>;
  if (fase !== "pronto" || !d) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="max-w-sm space-y-2">
          <ServerCog className="mx-auto h-10 w-10 text-muted-foreground" />
          <h1 className="text-lg font-semibold">{fase === "falha" ? "Não foi possível abrir o diagnóstico" : "Link indisponível"}</h1>
          <p className="text-sm text-muted-foreground">{fase === "falha" ? "Confira sua internet e tente novamente em instantes." : mensagemMotivoPublico("link")}</p>
          {fase === "falha" && <Button variant="outline" onClick={() => { setFase("carregando"); void carregar(); }}>Tentar novamente</Button>}
        </div>
      </div>
    );
  }

  const executando = d.status === "executando";
  const podeIniciar = !executando && !ocupado;
  return (
    <div className="min-h-dvh bg-muted/30 px-4 py-6">
      <main className="mx-auto max-w-xl space-y-4">
        <header className="flex items-center gap-3">
          {d.logo ? <img data-no-zoom src={d.logo} alt="" className="h-10 max-w-32 object-contain" /> : <ServerCog className="h-8 w-8 shrink-0 text-primary" />}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold">Diagnóstico do servidor</h1>
            <p className="truncate text-sm text-muted-foreground">{[d.marca, d.agente].filter(Boolean).join(" · ")}</p>
          </div>
        </header>

        {d.simulado && d.status !== "concluido" && <AvisoSimulacao />}
        {aviso && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{aviso}</p>}

        {d.status === "aguardando" && (
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <p className="text-sm">Vamos conferir a internet, o servidor, os serviços e os equipamentos do condomínio. Leva menos de um minuto e o resultado vai direto para a equipe de suporte.</p>
            {!d.agenteOnline && !d.simulado && <p className="text-sm text-warning-foreground">O servidor parece estar sem comunicação. Verifique se ele está ligado e com internet antes de iniciar.</p>}
            <Button size="lg" className="w-full" disabled={!podeIniciar} onClick={() => void iniciar()}>
              {ocupado === "iniciar" ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Play className="mr-2 h-5 w-5" />} Iniciar diagnóstico
            </Button>
          </section>
        )}

        {executando && (
          <section role="status" className="flex items-center gap-3 rounded-xl border bg-card p-4">
            <Loader2 className="h-6 w-6 shrink-0 animate-spin text-primary" />
            <div><p className="font-medium">Verificando o servidor…</p><p className="text-sm text-muted-foreground">Pode manter esta página aberta; o resultado aparece aqui sozinho.</p></div>
          </section>
        )}

        {(d.status === "erro" || d.status === "timeout") && (
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <p role="alert" className="text-sm text-destructive">{d.mensagemErro || "Não foi possível concluir o diagnóstico."}</p>
            <Button className="w-full" disabled={!podeIniciar} onClick={() => void iniciar()}>
              {ocupado === "iniciar" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCw className="mr-2 h-4 w-4" />} Tentar novamente
            </Button>
          </section>
        )}

        {d.status === "concluido" && (
          <section className="space-y-4 rounded-xl border bg-card p-4">
            {d.resultado ? (
              <RelatorioDiagnostico
                resultado={d.resultado} saude={d.saude} simulado={d.simulado}
                acaoServico={(sv) => {
                  if (estadoServico(sv.status) === "ativo") return null;
                  if (reinicioEmAndamento(d.acoes, sv.nome_tecnico) || ocupado === sv.nome_tecnico) return <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Restaurando…</span>;
                  if (!d.restauraveis.includes(sv.nome_tecnico)) return <span className="text-xs text-muted-foreground">O suporte vai cuidar</span>;
                  return <Button size="sm" disabled={!!ocupado} onClick={() => void restaurar(sv.nome_tecnico, sv.apelido || sv.nome_tecnico)}><RotateCw className="mr-1 h-4 w-4" /> Restaurar</Button>;
                }}
              />
            ) : <p role="alert" className="text-sm text-destructive">O resultado não pôde ser lido. Tente novamente.</p>}
            <p className="flex items-start gap-2 rounded-lg bg-success/10 p-3 text-sm text-success"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> Resultado enviado à equipe de suporte{d.concluidoEm ? ` em ${new Date(d.concluidoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}.</p>
            <Button variant="outline" className="w-full" disabled={!podeIniciar} onClick={() => void iniciar()}>
              {ocupado === "iniciar" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCw className="mr-2 h-4 w-4" />} Refazer diagnóstico
            </Button>
          </section>
        )}
      </main>
    </div>
  );
}
