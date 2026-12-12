import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { imprimirDocumento } from "@/components/relatorios/DreRelatorioPDF";

export type TituloRelatorioDados = {
  titulo: string;
  emitido: string;
  campos: [string, string][];
  kpis: [string, string][];
  itens: string[][] | null;
  parcelas: string[][];
  avisos: string[];
};

/** A click-time snapshot; never reads or writes financial records. */
export function TituloRelatorio({ dados, empresa, onClose }: {
  dados: TituloRelatorioDados; empresa: { nome: string; logo?: string }; onClose: () => void;
}) {
  const tabela = (cabecalhos: string[], linhas: string[][], numericas: number[] = []) => (
    <table className="dre-tab dre-tab-mini" style={{ tableLayout: "fixed" }}>
      <thead><tr>{cabecalhos.map((c, i) => <th key={c} className={numericas.includes(i) ? "r" : ""} style={{ overflowWrap: "anywhere" }}>{c}</th>)}</tr></thead>
      <tbody>{linhas.map((l, i) => <tr key={i}>{l.map((c, j) => <td key={j} className={numericas.includes(j) ? "r" : ""} style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{c || "—"}</td>)}</tr>)}</tbody>
    </table>
  );
  return <Dialog open onOpenChange={(o) => !o && onClose()}>
    <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-6xl">
      <DialogHeader><DialogTitle>{dados.titulo}</DialogTitle>
        <DialogDescription>Conteúdo atual da edição. Visualizar ou imprimir não salva alterações.</DialogDescription></DialogHeader>
      <div className="min-h-0 overflow-auto rounded border">
        <div id="titulo-edicao-print" className="dre-doc p-4">
          <header className="dre-head"><div className="dre-emp">
            {empresa.logo && <img src={empresa.logo} alt="" data-no-zoom />}
            <div><div className="dre-emp-nome">{empresa.nome}</div><div className="dre-rot">Relatório financeiro / gerencial • Confidencial</div></div>
          </div><div className="dre-head-dir"><div className="dre-rot">Emitido em</div>{dados.emitido}</div></header>
          <div className="dre-titulo"><h1>{dados.titulo}</h1><p>Espelho da edição — não comprova pagamento, recebimento ou salvamento.</p></div>
          <table className="dre-kpis"><tbody><tr>{dados.kpis.map(([l, v]) => <td key={l}><span>{l}</span><strong>{v}</strong></td>)}</tr></tbody></table>
          {dados.avisos.map((a) => <p key={a} className="my-2 font-semibold">{a}</p>)}
          <h2>1. Dados do lançamento</h2>{tabela(["Campo", "Conteúdo atual"], dados.campos)}
          <h2>2. Itens / rateio</h2>
          {dados.itens === null ? <p>Itens / rateio indisponíveis ou ainda carregando. Feche e abra novamente após o carregamento.</p> : dados.itens.length ?
            <>{tabela(["#", "Item", "Centro de custo", "Conta gerencial", "Qtd", "Unitário", "Total", "Tarifa prevista", "Final previsto"], dados.itens, [4, 5, 6, 7, 8])}
              <table className="dre-tab"><tbody><tr className="tot"><td>Total dos itens</td><td className="r">{dados.kpis.find(([l]) => l === "Total dos itens")?.[1] ?? "—"}</td></tr></tbody></table>
              <p className="mt-2">Tarifa e valor final são as estimativas exibidas na edição, não baixas realizadas.</p></> : <p>Nenhum item.</p>}
          {dados.parcelas.length > 0 && <><h2>3. Parcelas da série e prévias exibidas</h2>{tabela(["Parcela", "Vencimento", "Valor", "Situação"], dados.parcelas, [2])}</>}
          <p className="dre-rodape">Documento de conferência • Para gerar o PDF, selecione Salvar como PDF na janela de impressão.</p>
        </div>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Fechar</Button><Button onClick={() => imprimirDocumento("titulo-edicao-print")}><FileText className="mr-1 h-4 w-4" />Imprimir / PDF</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}