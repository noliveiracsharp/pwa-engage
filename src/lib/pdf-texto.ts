/** Texto das primeiras páginas de um PDF (boleto, conta de consumo), lido no navegador. */
export async function textoDoPdf(f: File): Promise<string> {
  const pdfjs = await (await import("@/lib/pdf-worker")).prepararPdfjs();
  const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
  const out: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    out.push(c.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  return out.join("\n");
}
