import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/layout/DialogoGlobal";

type Situacao = { disponivel?: boolean; status?: string | null; protocolo?: string; token?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) => (supabase as any).rpc(fn, args);
const ROTULO: Record<string, string> = { respondido: "em análise pela nossa equipe", em_retencao: "em análise pela nossa equipe", efetivado: "concluída" };

/** Zona de encerramento do contrato, visível só para a gestão do condomínio. */
export function RescisaoSindicoCard({ condominioId }: { condominioId: string }) {
  const navigate = useNavigate();
  const [abrindo, setAbrindo] = useState(false);
  const q = useQuery({
    queryKey: ["cond", "rescisao-portal", condominioId], enabled: !!condominioId,
    queryFn: async () => {
      const { data, error } = await rpc("fn_rescisao_portal_sindico", { p_condominio: condominioId, p_abrir: false });
      return (error ? null : data) as Situacao | null;
    },
  });
  const sit = q.data;
  if (!sit?.disponivel) return null;

  async function solicitar() {
    const ok = await confirmar({
      title: "Solicitar rescisão do contrato?",
      description: "Você verá as condições do contrato e os custos previstos antes de enviar. Nada é cancelado até você concluir o formulário.",
      confirmText: "Continuar",
    });
    if (!ok) return;
    setAbrindo(true);
    const { data, error } = await rpc("fn_rescisao_portal_sindico", { p_condominio: condominioId, p_abrir: true });
    setAbrindo(false);
    const token = (data as Situacao | null)?.token;
    if (error || !token) { toast.error("Não foi possível abrir a solicitação. Tente novamente."); return; }
    void navigate({ to: "/rescisao/$token", params: { token } });
  }

  const andamento = sit.status && ROTULO[sit.status];
  return (
    <section aria-labelledby="zona-rescisao" className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
      <h3 id="zona-rescisao" className="flex items-center gap-2 font-semibold text-destructive">
        <AlertTriangle className="size-5 shrink-0" aria-hidden /> Encerramento do contrato
      </h3>
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>Se o condomínio deseja encerrar o contrato de prestação de serviços, a solicitação é feita aqui, com transparência sobre os custos:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><strong className="text-foreground">Vigência:</strong> os contratos têm prazo mínimo (normalmente 24 ou 36 meses). Encerrando antes do fim, é cobrada a taxa de ativação prevista em contrato.</li>
          <li><strong className="text-foreground">Aviso prévio:</strong> o cancelamento respeita o aviso do contrato (30 ou 60 dias), o que gera uma ou duas mensalidades a mais.</li>
          <li><strong className="text-foreground">Produtos e serviços pontuais:</strong> suas parcelas continuam devidas; a rescisão encerra somente o contrato mensal selecionado.</li>
          <li><strong className="text-foreground">Equipamentos:</strong> itens em comodato passam por vistoria e devolução.</li>
          <li>Antes de enviar, você verá o cálculo previsto e responderá um breve diagnóstico. Nossa equipe pode entrar em contato para entender o motivo.</li>
        </ul>
      </div>
      {andamento ? (
        <p role="status" className="rounded-lg border bg-background p-3 text-sm">
          Solicitação de rescisão {andamento} — protocolo <strong>#{sit.protocolo}</strong>.
        </p>
      ) : (
        <div className="flex justify-end">
          <Button variant="destructive" className="w-full sm:w-auto" disabled={abrindo} onClick={() => void solicitar()}>
            {abrindo && <Loader2 className="size-4 animate-spin" />} Solicitar rescisão do contrato
          </Button>
        </div>
      )}
    </section>
  );
}
