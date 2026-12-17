import { Building2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Texto da ação da estrela, também usado no menu do usuário em telas menores. */
export function rotuloEmpresaPadrao(valor: string, padrao: string | null, nomePadrao?: string): string {
  if (valor && padrao === valor) return "Remover empresa padrão";
  return nomePadrao ? `Definir como empresa padrão (hoje: ${nomePadrao})` : "Definir como empresa padrão";
}

/** Seletor "Contexto da Empresa" do Master, com estrela para marcar a empresa em que o sistema abre. */
export function EmpresaContextoSeletor({ empresas, valor, padrao, onChange, onPadrao }: {
  empresas: { id: string; nome: string }[]; valor: string; padrao: string | null; onChange: (id: string) => void; onPadrao: (id: string) => void;
}) {
  const ehPadrao = !!valor && padrao === valor;
  const rotulo = rotuloEmpresaPadrao(valor, padrao, empresas.find((e) => e.id === padrao)?.nome);
  return (
    <div className="flex shrink-0 items-center sm:mr-1">
      <Select value={valor} onValueChange={onChange}>
        <SelectTrigger className="h-9 w-10 px-2 sm:w-[240px] sm:px-3 [&>span]:hidden sm:[&>span]:inline [&>svg:last-child]:hidden sm:[&>svg:last-child]:block" aria-label="Contexto da Empresa" title="Contexto da Empresa">
          <Building2 className="mr-1 h-4 w-4 shrink-0 text-muted-foreground" />
          <SelectValue placeholder="Contexto da Empresa" />
        </SelectTrigger>
        <SelectContent>
          {empresas.map((e) => <SelectItem key={e.id} value={e.id}>{e.nome}</SelectItem>)}
        </SelectContent>
      </Select>
      {/* Em celular e tablet a mesma ação fica no menu do usuário, para não apertar o topo. */}
      <Button type="button" size="icon" variant="ghost" autoLock={false} className="hidden size-9 shrink-0 lg:inline-flex" disabled={!valor}
        aria-pressed={ehPadrao} aria-label={rotulo} title={rotulo} onClick={() => onPadrao(valor)}>
        <Star className={cn("size-4", ehPadrao ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden />
      </Button>
    </div>
  );
}
