import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { useEffect, useState } from "react";
import { Copy, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { useAudit } from "@/lib/audit";

/** Mostra, direto na aba, o endereço para sites e anúncios enviarem leads às Ofertas. */
export function CaptacaoLeads({ canEdit }: { canEdit: boolean }) {
  const { empresaId } = useAudit();
  const [chave, setChave] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [lido, setLido] = useState(false);

  useEffect(() => {
    if (!empresaId) return;
    void consultaPorProcedure(supabase, "empresas", () => supabase.from("empresas")).select("leads_chave").eq("id", String(empresaId)).maybeSingle()
      .then(({ data }) => { setChave(((data as Record<string, unknown> | null)?.["leads_chave"] as string) ?? null); setLido(true); });
  }, [empresaId]);

  const url = chave && typeof window !== "undefined" ? `${window.location.origin}/api/public/leads?k=${chave}` : "";
  const exemplo = url
    ? `<form action="${url}" method="POST">\n  <input name="nome" required>\n  <input name="email" type="email">\n  <input name="telefone">\n  <input type="hidden" name="origem" value="Site">\n  <textarea name="mensagem"></textarea>\n  <button>Enviar</button>\n</form>`
    : "";

  const gerar = async () => {
    if (chave && !(await confirmar({ title: "Trocar a chave?", description: "Formulários com o endereço antigo deixam de funcionar." }))) return;
    setCarregando(true);
    const { data, error } = await supabase.rpc("crm_gerar_chave_leads" as never, { p_empresa_id: empresaId } as never);
    setCarregando(false);
    if (error) { toast.error("Rode o script atendeai-crm-captacao-leads.sql antes."); return; }
    setChave(String(data));
    toast.success("Endereço gerado.");
  };

  const copiar = (t: string) => { void navigator.clipboard.writeText(t); toast.success("Copiado."); };

  if (!lido) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />;

  return url ? (
    <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <Input readOnly value={url} aria-label="Endereço de captação" />
        <Button variant="outline" onClick={() => copiar(url)} aria-label="Copiar endereço" title="Copiar endereço"><Copy className="h-4 w-4" /></Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Campos aceitos: nome (obrigatório), email ou telefone, empresa, origem e mensagem. Funciona com formulário comum,
        Elementor, Typeform, RD Station, Zapier/Make ou JSON.
      </p>
      <Textarea readOnly rows={9} value={exemplo} aria-label="Exemplo de formulário" className="font-mono text-xs" />
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={() => copiar(exemplo)}><Copy className="mr-2 h-4 w-4" />Copiar exemplo</Button>
        {canEdit && <Button variant="ghost" onClick={gerar} disabled={carregando}><KeyRound className="mr-2 h-4 w-4" />Trocar chave</Button>}
      </div>
    </div>
  ) : (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Ainda não há um endereço de captação para esta empresa.</p>
      {canEdit && <Button onClick={gerar} disabled={carregando}><KeyRound className="mr-2 h-4 w-4" />Gerar endereço</Button>}
    </div>
  );
}
