import { Eye, FileCode2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { abrirArquivo } from '@/components/layout/VisualizadorArquivo';
import { documentosFiscal } from '@/lib/fiscal-documentos';
import type { Row } from '@/lib/row';

export function abrirDocumentoNota(nota: Row, tipo: 'pdf' | 'xml') {
  const url = documentosFiscal(nota)[tipo];
  if (!url) return;
  const titulo = `${nota['tipo'] === 'nfe' ? 'NF-e' : 'NFS-e'}${nota['numero'] ? ` #${nota['numero']}` : ''} · ${tipo.toUpperCase()}`;
  abrirArquivo({ url, titulo, tipo: tipo === 'pdf' ? 'application/pdf' : 'application/xml', nome: `nota-${String(nota['numero'] ?? nota['id'] ?? 'fiscal')}.${tipo}` });
}

export function DocumentosNotaFiscal({ nota, menu = false }: { nota: Row; menu?: boolean }) {
  const urls = documentosFiscal(nota);
  return <>{(['pdf', 'xml'] as const).filter(tipo => urls[tipo]).map(tipo => {
    const label = tipo === 'pdf' ? 'Ver nota fiscal (PDF)' : 'XML da nota fiscal';
    const Icone = tipo === 'pdf' ? Eye : FileCode2;
    return menu
      ? <DropdownMenuItem key={tipo} onClick={() => abrirDocumentoNota(nota, tipo)}><Icone className="h-4 w-4" />{label}{nota['numero'] ? ` #${nota['numero']}` : ''}</DropdownMenuItem>
      : <TooltipProvider key={tipo} delayDuration={200}><Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={label} onClick={() => abrirDocumentoNota(nota, tipo)}><Icone /></Button></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip></TooltipProvider>;
  })}</>;
}