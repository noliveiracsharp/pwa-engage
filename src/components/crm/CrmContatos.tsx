import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cake, Mail, Pencil, Phone, Plus, Repeat, Settings2, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { useAudit } from "@/lib/audit";
import { formatPhoneDisplay } from "@/lib/input-masks";
import {
  canalEfetivo, dataBr, hojeSaoPaulo, proximoAniversario, REGUA_PADRAO, type ContatoCrm, type ReguaCrm,
} from "@/lib/crm-contatos";
import type { Row } from "@/lib/row";
import { CrmContatoDialog } from "./CrmContatoDialog";
import { CrmReguaDialog } from "./CrmReguaDialog";

const SCRIPT = "conectcon-crm-consolidado.sql";
const semScript = (e: { code?: string; message?: string } | null) => !!e && /PGRST202|42883|fn_crm_/.test(`${e.code ?? ""} ${e.message ?? ""}`);
const ROTULO_FALHA: Record<string, string> = { falhou: "não foi enviada", incerto: "ficou sem confirmação", cancelado: "foi cancelada" };

/** Pessoas do cliente (síndico, zelador, gerente…) com aniversário e relacionamento periódico. Separadas dos contatos de cobrança. */
export function CrmContatos({ clienteId, cliente, readOnly }: { clienteId: string; cliente: Row; readOnly?: boolean | undefined }) {
  const qc = useQueryClient();
  const { empresaId: empresaAtiva } = useAudit();
  const empresaId = empresaAtiva == null ? null : String(empresaAtiva);
  const [edicao, setEdicao] = useState<ContatoCrm | "novo" | null>(null);
  const [reguaAberta, setReguaAberta] = useState(false);
  const hoje = hojeSaoPaulo();
  const nomeCliente = String(cliente["nome_fantasia"] ?? cliente["razao_social"] ?? cliente["nome"] ?? "");
  const chave = ["crm_contatos", clienteId, empresaId];

  const lista = useQuery({
    queryKey: chave, enabled: !!clienteId, retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_crm_contatos" as never, { p_cliente_id: clienteId, p_empresa_id: empresaId ?? null } as never);
      if (error) throw new Error(semScript(error) ? "sem-script" : "Não foi possível carregar os contatos. Verifique seu acesso e tente novamente.");
      return (data ?? []) as unknown as ContatoCrm[];
    },
  });
  const regua = useQuery({
    queryKey: ["crm_regua", empresaId], retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_crm_regua" as never, { p_empresa_id: empresaId ?? null } as never);
      if (error) throw new Error(error.message);
      return { ...REGUA_PADRAO, ...(data as unknown as Partial<ReguaCrm>) };
    },
  });
  const r = regua.data ?? REGUA_PADRAO;
  const recarregar = () => { void qc.invalidateQueries({ queryKey: ["crm_contatos", clienteId] }); void qc.invalidateQueries({ queryKey: ["crm_cargos"] }); };

  const excluir = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("fn_crm_contato_excluir" as never, { p_empresa_id: empresaId ?? null, p_id: id } as never);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { recarregar(); toast.success("Contato removido."); },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Não foi possível remover."),
  });

  if (lista.error?.message === "sem-script") {
    return <p className="rounded-lg border p-4 text-sm text-muted-foreground">Contatos do CRM indisponíveis: rode o script {SCRIPT} no SQL Editor.</p>;
  }
  const contatos = lista.data ?? [];

  return (
    <section aria-labelledby="crm-contatos-titulo" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <h3 id="crm-contatos-titulo" className="text-sm font-medium">Contatos do relacionamento</h3>
          <p className="text-xs text-muted-foreground">Pessoas deste cliente, como síndico, zelador ou gerente. Não recebem boleto nem nota fiscal.</p>
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0 max-sm:[&>*]:grow">
          <Button type="button" variant="outline" size="sm" className="max-sm:min-h-11" aria-label="Mensagens padrão da empresa" title="Mensagens padrão da empresa" onClick={() => setReguaAberta(true)}>
            <Settings2 className="mr-1 h-4 w-4" /> Mensagens padrão
          </Button>
          {!readOnly && (
            <Button type="button" size="sm" className="max-sm:min-h-11" onClick={() => setEdicao("novo")}><Plus className="mr-1 h-4 w-4" /> Adicionar</Button>
          )}
        </div>
      </div>

      {!r.ativo && <p role="status" className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">As mensagens automáticas estão pausadas para toda a empresa.</p>}
      {regua.data && !r.envio_disponivel && <p role="status" className="rounded-md border p-2 text-xs text-muted-foreground">O agendamento automático não está ativo neste banco: os contatos são salvos, mas as mensagens não saem sozinhas.</p>}
      {lista.isPending && <p role="status" className="text-sm text-muted-foreground">Carregando contatos…</p>}
      {lista.isError && <p role="alert" className="text-sm text-destructive">{lista.error.message}</p>}
      {lista.isSuccess && contatos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum contato cadastrado para este cliente.</p>}

      <ul className="space-y-2">
        {contatos.map((c) => {
          const canal = canalEfetivo(c);
          const aniv = proximoAniversario(c.data_nascimento, hoje);
          const falhas = (["aniversario", "relacionamento"] as const).flatMap((t) => {
            const u = c.ultimos?.[t];
            return u && ROTULO_FALHA[u.status] ? [`Última mensagem de ${t === "aniversario" ? "aniversário" : "relacionamento"} ${ROTULO_FALHA[u.status]}${u.erro ? `: ${u.erro}` : "."}`] : [];
          });
          return (
            <li key={c.id} className={`flex flex-col gap-2 rounded-md border p-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] ${c.ativo ? "" : "opacity-70"}`}>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {c.principal && <Star className="h-4 w-4 shrink-0 fill-warning text-warning" aria-label="Contato principal" />}
                  <span className="min-w-0 break-words text-sm font-medium">{c.nome}</span>
                  <Badge variant="secondary">{c.cargo}</Badge>
                  {!c.ativo && <Badge variant="outline">Inativo</Badge>}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {c.telefone && <span className="flex items-center gap-1"><Phone className="h-3.5 w-3.5 shrink-0" />{formatPhoneDisplay(c.telefone)}</span>}
                  {c.email && <span className="flex min-w-0 items-center gap-1"><Mail className="h-3.5 w-3.5 shrink-0" /><span className="break-all">{c.email}</span></span>}
                  {!c.telefone && !c.email && <span>Sem telefone ou e-mail</span>}
                </div>
                {c.data_nascimento && (
                  <p className="flex items-start gap-1 text-xs">
                    <Cake className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    <span>Aniversário em {dataBr(c.data_nascimento).slice(0, 5)}{aniv ? ` (próximo: ${dataBr(aniv)})` : ""} · mensagem automática {c.ativo && c.aniversario_ativo ? "ligada" : "desligada"}</span>
                  </p>
                )}
                <p className="flex items-start gap-1 text-xs">
                  <Repeat className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>{c.ativo && c.relacionamento_ativo
                    ? `Relacionamento a cada ${c.relacionamento_dias} dias${c.relacionamento_proximo ? ` · próximo envio em ${dataBr(c.relacionamento_proximo)}` : ""}${c.relacionamento_ultimo_em ? ` · último em ${dataBr(c.relacionamento_ultimo_em)}` : ""}`
                    : "Relacionamento periódico desligado"}</span>
                </p>
                {c.ativo && (c.aniversario_ativo || c.relacionamento_ativo) && (
                  <p className={`text-xs ${canal ? "text-muted-foreground" : "text-destructive"}`}>
                    {canal ? `Envio por ${canal === "whatsapp" ? "WhatsApp" : "e-mail"}.` : "Sem telefone ou e-mail para o canal escolhido: a mensagem não será enviada."}
                  </p>
                )}
                {falhas.map((t) => <p key={t} className="break-words text-xs text-destructive">{t}</p>)}
              </div>
              {!readOnly && (
                <div className="flex shrink-0 items-start gap-1 max-sm:justify-end max-sm:border-t max-sm:pt-2">
                  <Button type="button" size="icon" variant="ghost" className="max-sm:size-11" aria-label={`Editar ${c.nome}`} title="Editar" onClick={() => setEdicao(c)}><Pencil className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="max-sm:size-11" aria-label={`Excluir ${c.nome}`} title="Excluir" disabled={excluir.isPending}
                    onClick={async () => { if (await confirmar({ title: `Excluir ${c.nome}?`, description: "O contato e o histórico de mensagens automáticas dele serão removidos. Os registros da linha do tempo permanecem." })) excluir.mutate(c.id); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {edicao && (
        <CrmContatoDialog clienteId={clienteId} nomeCliente={nomeCliente} empresaId={empresaId} contato={edicao === "novo" ? null : edicao}
          regua={r} hoje={hoje} onClose={() => setEdicao(null)} onSalvo={() => { setEdicao(null); recarregar(); }} />
      )}
      {reguaAberta && <CrmReguaDialog empresaId={empresaId} regua={r} carregando={regua.isPending} erro={regua.isError} onClose={() => setReguaAberta(false)} />}
    </section>
  );
}
