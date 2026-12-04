import type { Row } from '@/lib/row';

/** Only HTTPS provider document links are eligible for viewing/download. */
export function urlDocumentoFiscal(valor: unknown): string | null {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  try {
    const url = new URL(valor);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function documentosFiscal(n: Row) {
  return { pdf: urlDocumentoFiscal(n['pdf_url']), xml: urlDocumentoFiscal(n['xml_url']) };
}