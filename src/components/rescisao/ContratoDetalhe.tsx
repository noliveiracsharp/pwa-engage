import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ExternalLink, FileText, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { abrirArquivo } from "@/components/layout/VisualizadorArquivo";
import { formatBRL } from "@/lib/orcamentos";
import { BUCKET_CONTRATOS, caminhoPdf, chaveContrato, erroPdf, type CentralContratos } from "@/lib/contratos-central";
import type { Contratacao } from "@/lib/rescisao";

const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(fn, args);

/** Detalhe da contratação selecionada: serviços e valores, PDF do contrato assinado e atalho para a Oferta. */
export function ContratoDetalhe({ contrato, central, clienteId, readOnly, onMudou }: {
  contrato: Contratacao; central: CentralContratos; clienteId: string; readOnly?: boolean | undefined; onMudou: () => void;
}) {
  const chave = chaveContrato(contrato);
  const itens = central.itens[chave] ?? [];
  const arquivo = central.arquivos[chave];
  const nome = contrato.numero || "Contrato anterior ao sistema";
  const campo = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);
  const recorrentes = itens.filter((i) => i.recorrente), pontuais = itens.filter((i) => !i.recorrente);
  const soma = (l: typeof itens) => l.reduce((s, i) => s + Number(i.valor || 0), 0);

  async function ver() {
    if (!arquivo) return;
    const { data, error } = await supabase.storage.from(BUCKET_CONTRATOS).createSignedUrl(arquivo.path, 300);
    if (error || !data) { toast.error("Não foi possível abrir o contrato."); return; }
    abrirArquivo({ url: data.signedUrl, titulo: `Contrato · ${nome}`, tipo: "application/pdf", nome: arquivo.nome ?? "contrato.pdf" });
  }
  async function enviar(file: File) {
    const erro = erroPdf(file);
    if (erro) { toast.error(erro); return; }
    setOcupado(true);
    const path = caminhoPdf(central.empresa_id, clienteId, chave, crypto.randomUUID());
    try {
      const up = await supabase.storage.from(BUCKET_CONTRATOS).upload(path, file, { contentType: "application/pdf" });
      if (up.error) throw new Error(up.error.message);
      const r = await rpc("fn_contrato_arquivo_salvar", { p_cliente_id: clienteId, p_chave: chave, p_path: path, p_nome: file.name, p_tamanho: file.size, p_empresa_id: central.empresa_id });
      if (r.error) { await supabase.storage.from(BUCKET_CONTRATOS).remove([path]); throw new Error(r.error.message); }
      if (typeof r.data === "string" && r.data) await supabase.storage.from(BUCKET_CONTRATOS).remove([r.data]);
      toast.success("Contrato em PDF anexado.");
      onMudou();
    } catch (e) {
      toast.error(`Não foi possível enviar o PDF: ${e instanceof Error ? e.message : "tente de novo."}`);
    } finally { setOcupado(false); if (campo.current) campo.current.value = ""; }
  }
  async function remover() {
    if (!(await confirmar({ title: "Remover o PDF deste contrato?", description: "O arquivo será apagado definitivamente. Os dados do contrato continuam salvos.", destructive: true, confirmText: "Remover" }))) return;
    setOcupado(true);
    try {
      const r = await rpc("fn_contrato_arquivo_remover", { p_cliente_id: clienteId, p_chave: chave, p_empresa_id: central.empresa_id });
      if (r.error) throw new Error(r.error.message);
      if (typeof r.data === "string" && r.data) await supabase.storage.from(BUCKET_CONTRATOS).remove([r.data]);
      toast.success("PDF removido.");
      onMudou();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível remover o PDF."); }
    finally { setOcupado(false); }
  }

  const grupo = (titulo: string, lista: typeof itens, sufixo: string) => lista.length > 0 && (
    <tbody>
      <tr className="bg-muted/40"><th scope="colgroup" colSpan={3} className="px-3 py-1.5 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">{titulo}</th></tr>
      {lista.map((i, n) => (
        <tr key={`${i.item_id ?? "item"}-${n}`} className="border-t border-border">
          <td className="px-3 py-2 break-words">{i.descricao}</td>
          <td className="px-3 py-2 text-right tabular-nums">{Number(i.quantidade) || 1}</td>
          <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatBRL(i.valor)}{sufixo}</td>
        </tr>
      ))}
      <tr className="border-t border-border font-semibold">
        <td colSpan={2} className="px-3 py-2">Total</td>
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatBRL(soma(lista))}{sufixo}</td>
      </tr>
    </tbody>
  );

  return (
    <section className="min-w-0 space-y-3 rounded-lg border border-border p-3 sm:p-4" aria-label={`Detalhes de ${nome}`}>
      <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
        <h3 className="min-w-0 break-words text-sm font-semibold sm:mr-auto">{nome}</h3>
        {contrato.oferta_id && (
          <Button asChild variant="outline" size="sm">
            <Link to="/orcamentos" search={{ abrir: contrato.oferta_id }}><ExternalLink className="mr-2 size-4" aria-hidden /> Abrir a Oferta</Link>
          </Button>
        )}
        {arquivo && <Button type="button" variant="outline" size="sm" onClick={ver}><FileText className="mr-2 size-4" aria-hidden /> Ver contrato (PDF)</Button>}
        {!readOnly && (
          <>
            <input ref={campo} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} aria-hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void enviar(f); }} />
            <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => campo.current?.click()}>
              {ocupado ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden /> : <Upload className="mr-2 size-4" aria-hidden />}
              {arquivo ? "Trocar PDF" : "Anexar contrato (PDF)"}
            </Button>
            {arquivo && <Button type="button" variant="ghost" size="icon" className="size-9 text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label="Remover o PDF do contrato" disabled={ocupado} onClick={remover}><Trash2 className="size-4" /></Button>}
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {arquivo ? `Arquivo: ${arquivo.nome ?? "contrato.pdf"}. ` : "Nenhum PDF anexado. "}
        {!readOnly && "Aceita um PDF de até 20 MB por contrato; o arquivo fica em pasta privada, visível só para a equipe."}
      </p>
      {itens.length === 0
        ? <p className="text-sm text-muted-foreground">{contrato.oferta_id ? "Esta Oferta não tem itens gravados." : "Nenhum serviço informado neste contrato. Edite o contrato abaixo para incluir os serviços recorrentes."}</p>
        : (
          <div className="min-w-0 overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[320px] text-sm">
              <caption className="sr-only">Itens de {nome}</caption>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">Item</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Qtd.</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Valor</th>
                </tr>
              </thead>
              {grupo("Serviços recorrentes", recorrentes, "/mês")}
              {grupo("Produtos e serviços pontuais", pontuais, "")}
            </table>
          </div>
        )}
    </section>
  );
}
