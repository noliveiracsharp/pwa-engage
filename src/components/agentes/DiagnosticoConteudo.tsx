import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Ban, Copy, Loader2, RotateCw, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { AvisoSimulacao, RelatorioDiagnostico } from "@/components/agentes/RelatorioDiagnostico";
import type { OsInicial } from "@/components/manutencoes/ManutencaoSheet";
import { despacharComandoAgente } from "@/lib/agentes.functions";
import {
  descricaoOsEquipamento, estadoServico, linkDiagnostico, linkDiagnosticoAtivo, mensagemFalhaDespacho, reinicioEmAndamento,
  ROTULO_STATUS_DIAGNOSTICO, validarServicoWhitelist, type StatusDiagnostico,
} from "@/lib/agentes";
import { rpcAgente, useAtualizarAgentes, type Diagnostico } from "@/lib/agentes-painel";
import { origemPublica } from "@/lib/dominio-publico";
import type { Row } from "@/lib/row";
import { cn } from "@/lib/utils";

const quando = (v: string | null) => (v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const ORIGEM: Record<string, string> = { painel: "Executado pela equipe", link_cliente: "Link enviado ao cliente", automatico: "Automático" };
const COR_STATUS: Record<StatusDiagnostico, string> = {
  aguardando: "bg-muted text-muted-foreground", executando: "bg-primary/15 text-primary", concluido: "bg-success/15 text-success",
  erro: "bg-destructive/15 text-destructive", timeout: "bg-warning/20 text-warning-foreground",
};
const ROTULO_ACAO: Record<string, string> = { pendente: "Enviando…", enviado: "Aguardando o servidor…", executado: "Concluído", erro: "Não concluído", timeout: "Sem resposta" };

export function SeloDiagnostico({ d }: { d: Diagnostico }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", COR_STATUS[d.status])}>{ROTULO_STATUS_DIAGNOSTICO[d.status]}</span>
      {d.simulado && <span className="rounded-full bg-warning/20 px-2 py-0.5 text-xs font-medium text-warning-foreground">Simulação</span>}
    </span>
  );
}

export const linkDoDiagnostico = (d: Diagnostico) => linkDiagnostico(origemPublica(), d.token_publico);

/**
 * Detalhes de um diagnóstico para a equipe: link do cliente, relatório, reinício de serviço liberado para o painel
 * e abertura de ordem de manutenção para equipamento sem comunicação. As permissões são conferidas de novo no banco.
 */
export function DiagnosticoConteudo({ diagnostico: d, agente, podeReiniciar, onAbrirOs }: {
  diagnostico: Diagnostico;
  agente: Row | undefined;
  podeReiniciar: boolean;
  onAbrirOs?: ((inicial: OsInicial) => void) | undefined;
}) {
  const despachar = useServerFn(despacharComandoAgente);
  const atualizar = useAtualizarAgentes();
  const [ocupado, setOcupado] = useState("");
  const nomeAgente = String(agente?.["nome"] ?? "Agente");
  const linkAtivo = linkDiagnosticoAtivo(d);

  async function copiar() {
    await navigator.clipboard.writeText(linkDoDiagnostico(d));
    toast.success("Link do diagnóstico copiado");
  }

  async function cancelarLink() {
    if (!(await confirmar({ title: "Cancelar o link?", description: "O cliente não conseguirá mais abrir este diagnóstico. O histórico continua guardado.", confirmText: "Cancelar link", destructive: true }))) return;
    setOcupado("link");
    const { error } = await rpcAgente("agente_diagnostico_revogar", { p_diagnostico: d.id });
    setOcupado("");
    if (error) { toast.error(error.message); return; }
    toast.success("Link cancelado");
    await atualizar();
  }

  async function reiniciar(servico: string, apelido: string) {
    if (ocupado) return;
    const ok = await confirmar({
      title: `Reiniciar ${apelido}?`,
      description: d.simulado
        ? "Este diagnóstico é uma simulação: nada será alterado no servidor do condomínio."
        : "O serviço será reiniciado agora no servidor do condomínio e pode ficar indisponível por alguns instantes.",
      confirmText: "Reiniciar",
    });
    if (!ok) return;
    setOcupado(servico);
    try {
      const { data, error } = await rpcAgente("agente_servico_reiniciar", { p_dispositivo: d.dispositivo_id, p_servico: servico, p_diagnostico: d.id, p_simulado: d.simulado });
      if (error) { toast.error(error.message); return; }
      const comandoId = String((data as { comando_id?: string } | null)?.comando_id ?? "");
      const r = await despachar({ data: { comandoId } });
      if (r.ok) toast.success(r.simulado ? "Reinício simulado concluído" : "Pedido de reinício enviado ao servidor");
      else toast.error(mensagemFalhaDespacho(r.erro));
    } catch {
      toast.error("Não foi possível enviar o pedido. Nada foi repetido automaticamente.");
    } finally {
      setOcupado("");
      await atualizar();
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="min-w-0 space-y-1">
          <SeloDiagnostico d={d} />
          <p className="text-muted-foreground">{ORIGEM[d.origem] ?? d.origem} em {quando(d.created_at)}{d.concluido_em ? ` · concluído em ${quando(d.concluido_em)}` : ""}</p>
        </div>
        {d.origem === "link_cliente" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{d.revogado_em ? "Link cancelado" : linkAtivo ? `Link válido até ${quando(d.expira_em)}` : "Link expirado"}</span>
            {linkAtivo && <Button size="sm" variant="outline" onClick={() => void copiar()}><Copy className="mr-1 h-4 w-4" /> Copiar link</Button>}
            {linkAtivo && <Button size="sm" variant="outline" disabled={ocupado === "link"} onClick={() => void cancelarLink()}><Ban className="mr-1 h-4 w-4" /> Cancelar link</Button>}
          </div>
        )}
      </div>

      {d.status === "aguardando" && (
        <>
          {d.simulado && <AvisoSimulacao />}
          <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">O cliente ainda não iniciou o diagnóstico. Assim que ele tocar em “Iniciar diagnóstico”, o resultado aparece aqui.</p>
        </>
      )}
      {d.status === "executando" && (
        <p role="status" className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3 text-sm"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Verificando o servidor do condomínio…</p>
      )}
      {(d.status === "erro" || d.status === "timeout") && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{d.mensagem_erro || "Não foi possível concluir o diagnóstico."}</p>
      )}
      {d.status === "concluido" && !d.resultado && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">O resultado deste diagnóstico não pôde ser lido.</p>
      )}
      {d.status === "concluido" && d.resultado && (
        <RelatorioDiagnostico
          resultado={d.resultado} saude={d.resumo_saude} simulado={d.simulado}
          acaoServico={(s) => {
            if (estadoServico(s.status) === "ativo") return null;
            if (reinicioEmAndamento(d.acoes, s.nome_tecnico) || ocupado === s.nome_tecnico) return <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Reiniciando…</span>;
            if (!podeReiniciar || !validarServicoWhitelist(agente?.["servicos_monitorados"], s.nome_tecnico, "painel")) return <span className="text-xs text-muted-foreground">Reinício não liberado</span>;
            return <Button size="sm" variant="outline" disabled={!!ocupado} onClick={() => void reiniciar(s.nome_tecnico, s.apelido || s.nome_tecnico)}><RotateCw className="mr-1 h-4 w-4" /> Reiniciar</Button>;
          }}
          acaoEquipamento={onAbrirOs ? (e) => (e.online ? null : (
            <Button size="sm" variant="outline" onClick={() => onAbrirOs({
              tipo: "corretiva", parceiro_id: String(agente?.["condominio_id"] ?? ""),
              ...(d.atendimento_id ? { atendimento_id: d.atendimento_id } : {}),
              descricao: descricaoOsEquipamento(e, nomeAgente, d.concluido_em),
            })}><Wrench className="mr-1 h-4 w-4" /> Abrir OS</Button>
          )) : undefined}
        />
      )}

      {d.acoes.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Reinícios pedidos neste diagnóstico</h3>
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {d.acoes.map((a) => (
              <li key={a.comando_id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span className="min-w-0 truncate font-medium">{a.servico}</span>
                <span className="text-xs text-muted-foreground">
                  {a.origem === "publico" ? "Pelo cliente" : a.origem === "painel" ? "Pela equipe" : "Automático"} · {quando(a.solicitado_em)} · {ROTULO_ACAO[a.status] ?? a.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
