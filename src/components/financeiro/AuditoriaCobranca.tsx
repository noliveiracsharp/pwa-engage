import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Loader2, Mail, MessageCircle, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatBRL } from "@/lib/orcamentos";
import { text } from "@/lib/crud";
import { rotuloEtapa } from "@/lib/regua-cobranca";

type Envio = { id: string; descricao: string; valor: number; etapa_dias: number; canal: string; destino: string | null; status: string; erro: string | null; enviado_em: string; aberturas: number; origem: string };
type Leitura = { envio_id: string; documento: string; lido_em: string };
type Dados = { envios: Envio[]; leituras: Leitura[] };
const eventos: Record<string, string> = { email: "Abertura de e-mail detectada", fatura: "Acessou a fatura", boleto: "Solicitou o boleto", nota: "Solicitou a nota fiscal" };
const estados: Record<string, string> = { enviado: "Aceito pelo provedor", falhou: "Falhou", aberto: "Acesso detectado", pendente: "Aguardando confirmação", incerto: "Envio sem confirmação" };
const fmt = (s: string) => new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function AuditoriaCobranca() {
  const { empresa } = useAuth();
  const empresaId = text(empresa?.["id"]);
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["cobranca-auditoria", empresaId], enabled: !!empresaId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_cobranca_auditoria" as never, { p_empresa_id: empresaId } as never);
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Auditoria indisponível.");
      return data as unknown as Dados;
    },
  });
  const lista = (query.data?.envios ?? []).filter(e => `${e.descricao} ${e.destino ?? ""}`.toLowerCase().includes(busca.toLowerCase()));
  return <div className="space-y-3">
    <div className="flex items-center gap-2"><Input aria-label="Pesquisar envios" placeholder="Pesquisar por título ou destino" value={busca} onChange={e => setBusca(e.target.value)} className="max-w-sm" /><Button size="icon" variant="outline" aria-label="Atualizar auditoria" title="Atualizar auditoria" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /></Button></div>
    {query.isPending && <Loader2 aria-label="Carregando envios" className="h-5 w-5 animate-spin" />}
    {query.isError && <p role="alert" className="text-destructive text-sm">Não foi possível carregar os envios: {query.error.message}</p>}
    {!query.isPending && !query.isError && !lista.length && <p className="text-muted-foreground text-sm">Nenhum envio encontrado.</p>}
    <div className="divide-y rounded-lg border">{lista.map(e => {
      const leituras = query.data?.leituras.filter(l => l.envio_id === e.id) ?? [];
      return <div key={e.id} className="space-y-2 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {e.canal === "whatsapp" ? <MessageCircle aria-label="WhatsApp" className="h-4 w-4" /> : <Mail aria-label="E-mail" className="h-4 w-4" />}
          <span className="font-medium">{e.descricao}</span><span className="text-muted-foreground">{formatBRL(e.valor)}</span>
          <span className="text-muted-foreground break-all">• {e.origem === "manual" ? "Envio manual" : rotuloEtapa(e.etapa_dias)} • {e.destino}</span>
          <Badge variant={e.status === "falhou" || e.status === "incerto" ? "destructive" : "secondary"}>{estados[e.status] ?? e.status}</Badge>
          <span className="text-muted-foreground text-xs">{fmt(e.enviado_em)}</span>
          {!!leituras.length && <Button size="icon" variant="ghost" aria-label="Ver acessos" title="Ver acessos" onClick={() => setAberto(aberto === e.id ? null : e.id)}><Eye className="h-4 w-4" /></Button>}
        </div>
        {e.erro && <p className="text-destructive text-xs">{e.erro}</p>}
        {aberto === e.id && <ul className="space-y-1 text-xs">{leituras.map((l, i) => <li key={`${l.lido_em}-${i}`}>{fmt(l.lido_em)} — {eventos[l.documento] ?? l.documento}</li>)}</ul>}
      </div>;
    })}</div>
  </div>;
}
