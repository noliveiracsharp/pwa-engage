import { useQuery } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CornerLeftUp, Mail, MessageCircle, RefreshCw, Send } from "lucide-react";
import type { ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChildTable, INSTANCIAS } from "@/components/empresas/EmpresaSheet";
import { EmpresaEmailPainel } from "@/components/empresas/EmpresaEmailPainel";
import { canalEmUso, resumoCanal, type EloCanal, type TipoCanal } from "@/lib/cond-canais";
import { cn } from "@/lib/utils";

const ESTILO = {
  proprio: { rotulo: "Próprio do condomínio", cls: "border-success/40 bg-success/10 text-foreground", Icone: CircleCheck },
  herdado: { rotulo: "Usando o da empresa acima", cls: "border-warning bg-warning/15 text-warning-foreground dark:text-warning", Icone: CornerLeftUp },
  nenhum: { rotulo: "Nenhum disponível", cls: "border-destructive/50 bg-destructive/10 text-destructive", Icone: CircleAlert },
} as const;

function Situacao({ tipo, cadeia, icone }: { tipo: TipoCanal; cadeia: EloCanal[]; icone: ReactNode }) {
  const uso = canalEmUso(cadeia, tipo);
  const e = ESTILO[uso.situacao];
  return (
    <div className="min-w-0 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">{icone}{tipo === "email" ? "E-mail" : "WhatsApp"}</span>
        <Badge variant="outline" className={cn("gap-1", e.cls)}><e.Icone className="size-3.5" aria-hidden />{e.rotulo}</Badge>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{resumoCanal(uso, tipo)}</p>
    </div>
  );
}

/**
 * Meu Condomínio → Canais de envio. O condomínio grava o próprio WhatsApp e e-mail nas mesmas
 * estruturas da empresa; em branco, os envios saem pela administradora e depois pela empresa acima.
 */
export function CanaisEnvioCondSecao({ condominioId, podeEditar }: { condominioId: string; podeEditar: boolean }) {
  const q = useQuery({
    queryKey: ["cond", "canais-envio", condominioId], retry: false, enabled: !!condominioId,
    queryFn: async (): Promise<EloCanal[]> => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = await (supabase as any).rpc("cond_canais_envio", { p_condominio: condominioId });
      if (r.error) throw new Error(r.error.message);
      return (r.data ?? []) as EloCanal[];
    },
  });

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (q.error) return (
    <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
      {/function|schema cache/i.test(String(q.error.message))
        ? "Para liberar esta aba, rode o script conectcon-condominios-canais-envio.sql no SQL Editor."
        : "Seu acesso não permite configurar os canais de envio deste condomínio."}
    </div>
  );
  const cadeia = q.data ?? [];
  const perms = { canCreate: podeEditar, canUpdate: podeEditar, canDelete: podeEditar };

  return (
    <div className="space-y-4">
      <section aria-labelledby="canais-situacao" className="space-y-3 rounded-lg border bg-card p-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
          <div className="min-w-0">
            <h2 id="canais-situacao" className="flex items-center gap-2 text-base font-semibold"><Send className="size-4 text-primary" aria-hidden />Por onde o condomínio envia</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Avisos, links de acesso e comunicados saem pelo WhatsApp e pelo e-mail gravados aqui. O que ficar em branco usa o da administradora e, depois, o da empresa responsável.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={q.isFetching} onClick={() => void q.refetch()}>
            <RefreshCw className={cn("size-4 sm:mr-1.5", q.isFetching && "animate-spin")} aria-hidden /><span className="max-sm:sr-only">Conferir de novo</span>
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2" aria-live="polite">
          <Situacao tipo="whatsapp" cadeia={cadeia} icone={<MessageCircle className="size-4 shrink-0 text-primary" aria-hidden />} />
          <Situacao tipo="email" cadeia={cadeia} icone={<Mail className="size-4 shrink-0 text-primary" aria-hidden />} />
        </div>
      </section>

      <section aria-labelledby="canais-whats" className="min-w-0 space-y-3 rounded-lg border bg-card p-4">
        <div>
          <h2 id="canais-whats" className="flex items-center gap-2 text-base font-semibold"><MessageCircle className="size-4 text-primary" aria-hidden />WhatsApp do condomínio</h2>
          <p className="mt-1 text-sm text-muted-foreground">Conecte um número só do condomínio. Sem número conectado e ligado aqui, vale o da empresa acima.</p>
        </div>
        <ChildTable config={INSTANCIAS} empresa={{ id: condominioId }} perms={perms} />
      </section>

      <section aria-labelledby="canais-email" className="min-w-0 space-y-3 rounded-lg border bg-card p-4">
        <div>
          <h2 id="canais-email" className="flex items-center gap-2 text-base font-semibold"><Mail className="size-4 text-primary" aria-hidden />E-mail do condomínio</h2>
          <p className="mt-1 text-sm text-muted-foreground">Cadastre o e-mail de saída do condomínio. Só passa a valer com servidor, usuário e senha preenchidos; sem isso, vale o da empresa acima.</p>
        </div>
        <EmpresaEmailPainel empresaId={condominioId} readOnly={!podeEditar} />
      </section>
    </div>
  );
}
