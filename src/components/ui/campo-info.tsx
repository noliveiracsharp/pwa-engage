import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** Ícone (i) ao lado do nome de um campo: abre a explicação por clique ou toque (funciona no celular e pelo teclado). */
export function CampoInfo({ rotulo, children, className }: { rotulo: string; children: React.ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Sobre o campo ${rotulo}`}
          className={cn("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", className)}
        >
          <Info className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] text-sm text-muted-foreground">{children}</PopoverContent>
    </Popover>
  );
}
