import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, FileX2, Loader2, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { DiagnosticoForm, ResumoCustos } from "@/components/rescisao/DiagnosticoForm";
import { ContratacoesCliente, chaveContrato } from "@/components/rescisao/ContratacoesCliente";
import { calcularRescisao, diagnosticoVazio, faltasDiagnostico, payloadDiagnostico, type Contrato, type Contratacao } from "@/lib/rescisao";

export const Route = createFileRoute("/rescisao/$token")({
  staticData: { sitemap: false },
  ssr: false,
  head: () => ({
    meta: [
      { title: "Contrato e encerramento — ConectCon®" },
      { name: "description", content: "Consulte as condições do contrato e solicite o encerramento com o Diagnóstico de Encerramento." },
      { property: "og:title", content: "Contrato e encerramento — ConectCon®" },
      { property: "og:description", content: "Consulte as condições do contrato e solicite o encerramento." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RescisaoPublica,
});

type Dados = {
  oferta_id?: string | null; contratacoes: Contratacao[]; encontrado: boolean; status: string; protocolo: string; respondido_em: string | null;
  cliente_nome: string | null; empresa_nome: string | null; empresa_logo: string | null; contrato: Contrato | null;
};
const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(fn, args);
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

function RescisaoPublica() {
  const { token } = Route.useParams();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [etapa, setEtapa] = useState<"contrato" | "form" | "fim">("contrato");
  const [d, setD] = useState(diagnosticoVazio());
  const [enviando, setEnviando] = useState(false);
  const [faltas, setFaltas] = useState<string[]>([]);
  const [protocolo, setProtocolo] = useState("");
  const [selecionado, setSelecionado] = useState("");

  useEffect(() => {
    void rpc("fn_rescisao_publica_ver", { p_token: token }).then(({ data, error }) => {
      const x = data as Dados | null;
      if (error || !x?.encontrado) setErro("Link inválido ou expirado. Fale com a nossa equipe para receber um novo link.");
      else { setDados(x); if (x.status !== "aguardando_cliente") { setProtocolo(x.protocolo); setEtapa("fim"); } }
    });
  }, [token]);

  const contratacoes = dados?.contratacoes ?? [];
  const elegiveis = contratacoes.filter((c) => c.apto && !c.rescindido && !c.em_analise);
  const contrato = elegiveis.find((c) => chaveContrato(c) === (dados?.oferta_id || selecionado)) ?? (!dados?.oferta_id && elegiveis.length === 1 ? elegiveis[0] : undefined);
  const calculo = useMemo(() => calcularRescisao(contrato ?? {}, hoje()), [contrato]);

  async function enviar() {
    const f = faltasDiagnostico(d);
    if (!contrato) f.push("Selecione um contrato recorrente");
    setFaltas(f);
    if (f.length) return;
    setEnviando(true);
    const { data, error } = await rpc("fn_rescisao_publica_enviar", {
      p_token: token, p_dados: { ...payloadDiagnostico(d), oferta_id: contrato?.oferta_id ?? null },
      p_calculo: { ...calculo, cancelar: undefined },
    });
    setEnviando(false);
    if (error) { setFaltas([/respondido/.test(error.message) ? "Este diagnóstico já foi respondido." : "Não foi possível enviar agora. Tente novamente."]); return; }
    setProtocolo((data as { protocolo?: string })?.protocolo ?? "");
    setEtapa("fim");
    window.scrollTo({ top: 0 });
  }

  if (erro) return <div className="grid min-h-screen place-items-center p-6 text-center text-muted-foreground">{erro}</div>;
  if (!dados) return <div className="grid min-h-screen place-items-center"><Loader2 className="h-6 w-6 animate-spin" aria-label="Carregando" /></div>;
  const cond = dados.cliente_nome ?? "Condomínio";

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          {dados.empresa_logo ? <img src={dados.empresa_logo} alt={dados.empresa_nome ?? "Logo"} className="h-8 w-auto" /> : <span className="font-semibold text-primary">{dados.empresa_nome ?? "ConectCon®"}</span>}
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        {etapa === "fim" ? (
          <section className="space-y-3 rounded-lg border border-border bg-card p-6 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-primary" />
            <h1 className="text-xl font-semibold">Solicitação recebida</h1>
            <p className="text-muted-foreground">Obrigado por responder. Nossa equipe vai confirmar as condições e entrar em contato.</p>
            {protocolo && <p className="text-sm">Protocolo: <b>{protocolo}</b></p>}
          </section>
        ) : (
          <>
            <section className="space-y-3 rounded-lg border border-border bg-card p-5">
              <h1 className="text-xl font-semibold">Diagnóstico de Encerramento — ConectCon®</h1>
              <p className="text-sm">Prezado(a), agradecemos pela parceria até aqui. Para encerrarmos este ciclo com transparência e melhorarmos continuamente nossos serviços, pedimos 2 minutos para responder a este diagnóstico.</p>
              <p className="flex gap-2 text-sm text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <span><b>Privacidade e Proteção de Dados (LGPD):</b> todas as informações fornecidas são tratadas com total confidencialidade e sigilo, sendo utilizadas exclusivamente para análise interna e evolução da nossa prestação de serviços, sem compartilhamento com terceiros.</span></p>
            </section>
            <section className="space-y-3 rounded-lg border border-border bg-card p-5">
              <h2 className="text-base font-semibold">Condições do contrato — {cond}</h2>
              <ContratacoesCliente contratacoes={contratacoes} selecionado={contrato ? chaveContrato(contrato) : ""} selecionar={setSelecionado} fixo={!!dados.oferta_id} />
              {contrato && <ResumoCustos c={calculo} publico />}
              {!Array.isArray(dados.contratacoes) && <p role="alert" className="text-sm text-destructive">As contratações precisam ser atualizadas pela equipe antes da solicitação.</p>}
              {etapa === "contrato" && (
                <Button variant="destructive" className="w-full sm:w-auto" disabled={!contrato} onClick={() => setEtapa("form")}>
                  <FileX2 className="mr-2 h-4 w-4" /> Solicitar rescisão do contrato
                </Button>
              )}
            </section>
            {etapa === "form" && (
              <>
                <DiagnosticoForm d={d} set={setD} condominio={cond} disabled={enviando} />
                <section className="space-y-3 rounded-lg border border-border bg-card p-5">
                  <Label htmlFor="dg-aceite" className="flex cursor-pointer items-start gap-2 font-normal">
                    <Checkbox id="dg-aceite" className="mt-0.5" checked={d.aceite_custos} onCheckedChange={(v) => setD({ ...d, aceite_custos: v === true })} />
                    Estou ciente das condições contratuais, dos custos e do aviso prévio apresentados acima. As parcelas de produtos e serviços pontuais permanecem devidas.
                  </Label>
                  {faltas.length > 0 && <p role="alert" className="text-sm text-destructive">Falta preencher: {faltas.join(", ")}.</p>}
                  <div className="grid gap-2 sm:flex sm:justify-end">
                    <Button variant="outline" onClick={() => setEtapa("contrato")} disabled={enviando}>Cancelar</Button>
                    <Button onClick={() => void enviar()} disabled={enviando}>
                      {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Confirmar solicitação de rescisão
                    </Button>
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
