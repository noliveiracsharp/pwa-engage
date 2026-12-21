import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { autorizacaoPosterior, estadoEnvio, eventoAcesso, limiteComprovacao, type DadosComprovacao, type NotaComprovacao } from "@/lib/cobranca-comprovacao";

const dataHora = (s: string | null) => s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }) : "Não registrada";

export function AuditoriaTituloDialog({ empresaId, tituloId, descricao, verNotas, onClose, onEnviarNota }: {
  empresaId: string; tituloId: string; descricao: string; verNotas: boolean; onClose: () => void;
  onEnviarNota?: (nota: NotaComprovacao) => void;
}) {
  const q = useQuery({
    queryKey: ["cobranca-comprovacao", empresaId, tituloId], enabled: !!empresaId && !!tituloId, retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_cobranca_comprovacao" as never, { p_empresa_id: empresaId, p_titulo_id: tituloId } as never);
      if (error) throw new Error(/PGRST202|42883/.test(error.code) ? "Instale o script de comprovação de cobrança no banco antes de consultar este histórico." : "Não foi possível consultar o histórico. Verifique seu acesso e tente novamente.");
      return data as unknown as DadosComprovacao;
    },
  });
  return <Dialog open onOpenChange={o => !o && onClose()}>
    <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] max-w-3xl overflow-y-auto break-words p-4 sm:p-6 [&>*]:min-w-0">
      <DialogHeader><DialogTitle>Histórico de envios e acessos</DialogTitle><DialogDescription className="break-words">{descricao}</DialogDescription></DialogHeader>
      <p className="rounded-lg border bg-muted/40 p-3 text-xs">{limiteComprovacao}</p>
      {q.isPending && <p role="status">Consultando histórico…</p>}
      {q.isError && <p role="alert" className="text-sm text-destructive">{q.error.message}</p>}
      {q.data && <>
        {q.data.limitado && <p role="status" className="text-sm text-warning">Exibindo os 500 envios mais recentes deste título.</p>}
        {verNotas && q.data.notas.length > 0 && <section aria-label="Registros fiscais" className="space-y-3">
          <h2 className="font-semibold">Notas fiscais — emissão não é envio</h2>
          {q.data.notas.map(n => <div key={n.id} className="space-y-2 rounded-lg border p-3 text-sm">
            <p className="font-medium">{n.tipo === "nfe" ? "NF-e" : "NFS-e"} #{n.numero || "sem número"} • {n.status}</p>
            <p>Registro criado: {dataHora(n.criada_em)}</p>
            <p>Autorização registrada no sistema: {dataHora(n.autorizacao_registrada_em)}</p>
            <p className="text-xs text-muted-foreground">Confira a data fiscal oficial no PDF/XML. Esta data registrada não comprova envio ao cliente.</p>
            {autorizacaoPosterior(n, q.data!.envios) && <p role="status" className="rounded border border-warning/40 bg-warning/10 p-2 text-warning">Autorização registrada após os envios confirmados deste histórico. Não há envio confirmado posterior; a inclusão desta nota no envio anterior não está comprovada.</p>}
            {onEnviarNota && n.status === "autorizada" && <Button variant="outline" className="h-auto min-h-11 whitespace-normal py-2 max-sm:w-full" onClick={() => onEnviarNota(n)}>Enviar link da fatura com esta nota</Button>}
          </div>)}
        </section>}
        <section aria-label="Envios do título" className="space-y-3">
          <h2 className="font-semibold">Mensagens e acessos por destinatário</h2>
          {!q.data.envios.length && <p className="text-sm text-muted-foreground">Nenhum envio registrado para este título. Isso não comprova que nunca houve envio fora do sistema.</p>}
          {q.data.envios.map(e => {
            const ls = q.data!.leituras.filter(l => l.envio_id === e.id);
            return <article key={e.id} className="min-w-0 space-y-2 rounded-lg border p-3 text-sm">
              <p className="font-semibold">{e.canal === "whatsapp" ? "WhatsApp" : "E-mail"} • {estadoEnvio(e.status, !!ls.length || !!e.aberto_em || e.aberturas > 0)}</p>
              <p className="break-all">Destino registrado: {e.destino || "Não registrado"}</p>
              <p>{e.status === "pendente" || e.status === "falhou" || e.status === "incerto" ? "Tentativa registrada" : "Envio registrado"}: {dataHora(e.enviado_em)}</p>
              <p>Origem: {e.origem === "manual" ? "Manual (cobrança ou reenvio do link)" : "Régua automática"}</p>
              <p className="break-all text-xs text-muted-foreground">Identificador do envio: {e.id}</p>
              {e.erro && <p className="break-words text-destructive">{e.erro}</p>}
              <ul className="space-y-1 border-t pt-2 text-xs">{ls.map((l, i) => <li key={`${l.lido_em}-${i}`}>{dataHora(l.lido_em)} — {eventoAcesso(l.documento)}</li>)}</ul>
              {!ls.length && <p className="text-xs text-muted-foreground">{e.aberto_em || e.aberturas > 0 || e.status === "aberto" ? "Há indicação de acesso, mas sem detalhe do documento neste registro." : "Sem acesso registrado; isso não comprova que a mensagem não foi recebida."}</p>}
            </article>;
          })}
        </section>
      </>}
      <DialogFooter className="gap-2"><Button variant="outline" className="min-h-11" disabled={q.isFetching} onClick={() => void q.refetch()}>Atualizar histórico</Button><Button className="min-h-11" onClick={onClose}>Fechar</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}