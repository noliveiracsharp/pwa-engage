import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Cpu, FlaskConical, Globe, Network, Server, Wifi, WifiOff, XCircle } from "lucide-react";
import {
  estadoServico, nomeEquipamento, ROTULO_SAUDE, type EquipamentoLido, type ResultadoDiagnostico, type SaudeDiagnostico,
} from "@/lib/agentes";
import { cn } from "@/lib/utils";

type Servico = ResultadoDiagnostico["servicos"][number];

const SAUDE: Record<SaudeDiagnostico, { cls: string; icone: typeof CheckCircle2; texto: string }> = {
  saudavel: { cls: "border-success/40 bg-success/10 text-success", icone: CheckCircle2, texto: "Internet, servidor, serviços e equipamentos responderam normalmente." },
  atencao: { cls: "border-warning/50 bg-warning/15 text-warning-foreground", icone: AlertTriangle, texto: "Há itens que merecem acompanhamento. Veja os detalhes abaixo." },
  critico: { cls: "border-destructive/40 bg-destructive/10 text-destructive", icone: XCircle, texto: "Encontramos uma falha que afeta o funcionamento. Veja os detalhes abaixo." },
};

const ms = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ms`);
const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);
function ligado(seg: number | null) {
  if (seg == null) return "—";
  const d = Math.floor(seg / 86400);
  const h = Math.floor((seg % 86400) / 3600);
  return d > 0 ? `${d} dia${d > 1 ? "s" : ""} e ${h} h` : `${h} h`;
}

/** Aviso fixo de simulação: aparece em toda tela que mostra um diagnóstico simulado. */
export function AvisoSimulacao({ className }: { className?: string }) {
  return (
    <div role="status" className={cn("flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/15 p-3 text-sm text-warning-foreground", className)}>
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
      <span><b>Simulação.</b> Os dados abaixo são de exemplo, para teste: nada foi consultado nem alterado no servidor do condomínio.</span>
    </div>
  );
}

function Medida({ rotulo, valor, alerta }: { rotulo: string; valor: string; alerta?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card p-3">
      <dt className="truncate text-xs text-muted-foreground">{rotulo}</dt>
      <dd className={cn("text-base font-semibold tabular-nums", alerta && "text-destructive")}>{valor}</dd>
    </div>
  );
}

function Uso({ rotulo, valor }: { rotulo: string; valor: number | null }) {
  const v = valor == null ? 0 : Math.min(100, Math.max(0, valor));
  const cor = valor == null ? "bg-muted-foreground/40" : v >= 90 ? "bg-destructive" : v >= 75 ? "bg-warning" : "bg-success";
  return (
    <div className="min-w-0">
      <div className="flex justify-between text-xs text-muted-foreground"><span>{rotulo}</span><span className="tabular-nums">{pct(valor)}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={rotulo} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)}>
        <div className={cn("h-full rounded-full", cor)} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

const Secao = ({ titulo, icone: Icone, children }: { titulo: string; icone: typeof Globe; children: ReactNode }) => (
  <section className="space-y-2">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><Icone className="h-4 w-4 text-primary" /> {titulo}</h3>
    {children}
  </section>
);

/**
 * Relatório do diagnóstico, igual no painel, no atendimento e na página do cliente.
 * `acaoServico` e `acaoEquipamento` recebem os botões permitidos em cada tela (restaurar serviço, abrir OS).
 */
export function RelatorioDiagnostico({ resultado: r, saude, simulado, acaoServico, acaoEquipamento }: {
  resultado: ResultadoDiagnostico;
  saude: SaudeDiagnostico | null;
  simulado: boolean;
  acaoServico?: ((s: Servico) => ReactNode) | undefined;
  acaoEquipamento?: ((e: EquipamentoLido) => ReactNode) | undefined;
}) {
  const s = saude ? SAUDE[saude] : null;
  const equipamentos = [...r.equipamentos].sort((a, b) => Number(a.online) - Number(b.online) || nomeEquipamento(a).localeCompare(nomeEquipamento(b), "pt-BR", { numeric: true }));
  const offline = equipamentos.filter((e) => !e.online).length;
  return (
    <div className="space-y-5">
      {simulado && <AvisoSimulacao />}
      {s && saude && (
        <div className={cn("flex items-start gap-3 rounded-lg border p-3", s.cls)}>
          <s.icone className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0"><p className="font-semibold">{ROTULO_SAUDE[saude]}</p><p className="text-sm">{s.texto}</p></div>
        </div>
      )}

      <Secao titulo="Internet e rede" icone={Globe}>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Medida rotulo="Roteador" valor={ms(r.rede.latencia_gateway_ms)} />
          <Medida rotulo="Internet (DNS)" valor={r.rede.dns_ok ? ms(r.rede.latencia_dns_ms) : "Sem resposta"} alerta={!r.rede.dns_ok} />
          <Medida rotulo="ConectCon" valor={r.rede.latencia_nuvem_ms == null ? "Sem resposta" : ms(r.rede.latencia_nuvem_ms)} alerta={r.rede.latencia_nuvem_ms == null} />
          <Medida rotulo="Perda de sinal" valor={pct(r.rede.perda_pacotes_pct)} alerta={(r.rede.perda_pacotes_pct ?? 0) > 2} />
        </dl>
      </Secao>

      <Secao titulo="Servidor local" icone={Cpu}>
        <div className="space-y-3 rounded-lg border bg-card p-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Uso rotulo="Processador" valor={r.servidor.cpu_pct} />
            <Uso rotulo="Memória" valor={r.servidor.ram_pct} />
            <Uso rotulo="Disco" valor={r.servidor.disco_pct} />
          </div>
          <p className="text-xs text-muted-foreground">
            {[r.servidor.hostname, `Ligado há ${ligado(r.servidor.uptime_seg)}`, r.servidor.temperatura_c != null ? `${Math.round(r.servidor.temperatura_c)} °C` : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
      </Secao>

      <Secao titulo={`Serviços (${r.servicos.length})`} icone={Server}>
        {r.servicos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum serviço acompanhado neste servidor.</p> : (
          <ul className="divide-y rounded-lg border bg-card">
            {r.servicos.map((sv) => {
              const estado = estadoServico(sv.status);
              return (
                <li key={sv.nome_tecnico} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{sv.apelido || sv.nome_tecnico}</p>
                    <p className={cn("text-xs", estado === "ativo" ? "text-success" : estado === "parado" ? "text-destructive" : "text-warning-foreground")}>
                      {estado === "ativo" ? "Funcionando" : estado === "parado" ? "Parado" : "Situação indefinida"}
                    </p>
                  </div>
                  <div className="shrink-0">{acaoServico?.(sv)}</div>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>

      <Secao titulo={`Equipamentos (${r.equipamentos.length}${offline ? ` · ${offline} sem comunicação` : ""})`} icone={Network}>
        {equipamentos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum equipamento cadastrado para conferência.</p> : (
          <ul className="divide-y rounded-lg border bg-card">
            {equipamentos.map((e) => (
              <li key={e.ip} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 p-3">
                {e.online ? <Wifi className="h-4 w-4 shrink-0 text-success" aria-hidden /> : <WifiOff className="h-4 w-4 shrink-0 text-destructive" aria-hidden />}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{nomeEquipamento(e)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {e.ip} · {e.online ? `Respondendo${e.latencia_ms != null ? ` em ${ms(e.latencia_ms)}` : ""}` : "Sem comunicação"}
                  </p>
                </div>
                <div className="shrink-0">{acaoEquipamento?.(e)}</div>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}
