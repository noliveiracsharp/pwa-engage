import { Copy, GitCommitHorizontal } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ambienteDoHost } from "@/lib/dominio-publico";
import { COMMIT, dataDoBuild } from "@/lib/versao";

const rotulo = () => (COMMIT ? `Commit ${COMMIT}` : "Commit não identificado");
const detalhe = () => [typeof window !== "undefined" ? ambienteDoHost(window.location.hostname) : "", dataDoBuild()].filter(Boolean).join(" · ");
const copiar = () => {
  if (!COMMIT) return;
  void navigator.clipboard?.writeText(COMMIT).then(() => toast.success("Commit copiado."), () => toast.error("Não foi possível copiar."));
};

/** Linha do menu da foto: mostra o commit em uso e copia ao tocar. */
export function VersaoMenuItem() {
  return (
    <DropdownMenuItem onSelect={copiar} aria-label={`${rotulo()}. ${detalhe()}. Toque para copiar.`} className="items-start">
      <GitCommitHorizontal className="mt-0.5 mr-2 h-4 w-4 shrink-0" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-mono text-xs">{rotulo()}</span>
        <span className="text-muted-foreground text-xs">{detalhe()}</span>
      </span>
    </DropdownMenuItem>
  );
}

/** Rodapé de "Meus dados": mesmo commit, com botão de copiar. */
export function VersaoRodape() {
  return (
    <button type="button" onClick={copiar} disabled={!COMMIT} aria-label={`${rotulo()}. ${detalhe()}. Copiar.`}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-md text-left text-xs outline-hidden focus-visible:ring-2">
      <span className="flex min-w-0 flex-col max-sm:flex-row max-sm:gap-1.5">
        <span className="shrink-0 font-mono">{rotulo()}</span>
        <span className="truncate">{detalhe()}</span>
      </span>
      {COMMIT && <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden />}
    </button>
  );
}
