import { useId, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { navegarPeriodo, periodoPreset, PRESETS_PERIODO, rotuloPeriodo, type Periodo } from "@/lib/periodo-vencimento";
import { cn } from "@/lib/utils";

export function PeriodoNavegavel({ label = "Vencimento", value, onChange, mesesCompletos = false }: { label?: string; value: Periodo; onChange: (p: Periodo) => void; mesesCompletos?: boolean }) {
  const semSetas = value.preset === "todo";
  const [aberto, setAberto] = useState(false);
  const [de, setDe] = useState(value.de);
  const [ate, setAte] = useState(value.ate);
  const invalido = !de || !ate || de > ate;

  const abertoEm = useRef(0);
  const abrirPersonalizado = () => {
    const m = periodoPreset("mes");
    setDe(value.de || m.de);
    setAte(value.ate || m.ate);
    // Aguarda o menu fechar por completo; o clique que fechou o menu não deve fechar o quadro.
    setTimeout(() => { abertoEm.current = Date.now(); setAberto(true); }, 50);
  };
  const aplicar = () => {
    if (invalido) return;
    onChange({ preset: "personalizado", de, ate });
    setAberto(false);
  };

  return (
    <div data-busca="1" className="min-w-0 max-w-full space-y-1">
      <Label className="text-xs">{label}</Label>
      <Popover open={aberto} onOpenChange={setAberto}>
        <PopoverAnchor asChild>
          <div className="bg-background flex w-fit max-w-full items-center rounded-md border border-border">
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-r-none" disabled={semSetas}
              aria-label="Período anterior" onClick={() => onChange(navegarPeriodo(value, -1, { mesesCompletos }))}><ChevronLeft className="h-4 w-4" /></Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" className="h-auto min-h-9 min-w-0 sm:min-w-44 rounded-none border-x border-border px-2 sm:px-3 font-medium" title="Clique aqui para selecionar outro período">
                  <span className="whitespace-normal">{rotuloPeriodo(value)}</span><ChevronDown className="ml-1 h-4 w-4 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" onCloseAutoFocus={(e) => e.preventDefault()}>
                {PRESETS_PERIODO.map((o) => (
                  <DropdownMenuItem key={o.value} className={cn(value.preset === o.value && "bg-accent font-medium")}
                    onSelect={() => (o.value === "personalizado" ? abrirPersonalizado() : onChange(periodoPreset(o.value, undefined, { mesesCompletos })))}>
                    {o.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-l-none" disabled={semSetas}
              aria-label="Próximo período" onClick={() => onChange(navegarPeriodo(value, 1, { mesesCompletos }))}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </PopoverAnchor>
        <PopoverContent align="start" className="w-auto p-0" aria-label="Período personalizado"
          onOpenAutoFocus={(e) => { e.preventDefault(); setTimeout(() => document.getElementById("periodo-de")?.focus(), 0); }}
          onFocusOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => { if (Date.now() - abertoEm.current < 400) e.preventDefault(); }}>
          <form onSubmit={(e) => { e.preventDefault(); aplicar(); }}>
            <div className="flex items-end gap-2 p-4">
              <div className="space-y-1">
                <Label htmlFor="periodo-de" className="text-xs">Data inicial</Label>
                <Input id="periodo-de" type="date" className="w-40" value={de} onChange={(e) => setDe(e.target.value)} />
              </div>
              <span className="pb-2 text-sm text-muted-foreground">até</span>
              <div className="space-y-1">
                <Label htmlFor="periodo-ate" className="text-xs">Data final</Label>
                <Input id="periodo-ate" type="date" className="w-40" min={de || undefined} value={ate} onChange={(e) => setAte(e.target.value)} />
              </div>
            </div>
            {de && ate && de > ate && <p role="alert" className="px-4 pb-2 text-xs text-destructive">A data final deve ser igual ou posterior à inicial.</p>}
            <div className="flex justify-between gap-2 border-t border-border p-3">
              <Button type="button" variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
              <Button type="submit" disabled={invalido}>Aplicar filtro</Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** Seletor exclusivamente mensal: preserva o filtro yyyy-mm e vazio = todos. */
export function MesNavegavel({ value, onChange }: { value: string; onChange: (mes: string) => void }) {
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const periodo = periodoPreset("mes", value ? `${value}-01` : undefined);
  const mover = (dir: 1 | -1) => onChange(navegarPeriodo(periodo, dir).de.slice(0, 7));
  return (
    <div data-fixo="1" className="min-w-0 max-w-full space-y-1">
      <Label className="text-xs" htmlFor={id}>Mês</Label>
      <div className="bg-background flex w-fit max-w-full items-center rounded-md border border-border">
        <Button type="button" variant="ghost" size="icon" autoLock={false} className="h-9 w-9 shrink-0 rounded-r-none"
          aria-label="Mês anterior" onClick={() => mover(-1)}><ChevronLeft /></Button>
        <Popover open={aberto} onOpenChange={setAberto}>
          <PopoverAnchor asChild>
            <Button id={id} type="button" variant="ghost" className="h-auto min-h-9 min-w-0 rounded-none border-x border-border px-2 sm:px-3"
              aria-label="Selecionar mês" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}>
              <span className="whitespace-normal">{value ? rotuloPeriodo(periodo) : "Todos os meses"}</span><CalendarDays />
            </Button>
          </PopoverAnchor>
          <PopoverContent align="start" className="w-60 max-w-[calc(100vw-2rem)] space-y-2">
            <Label htmlFor={`${id}-campo`}>Escolher mês</Label>
            <Input id={`${id}-campo`} type="month" value={value} onChange={(e) => { onChange(e.target.value); setAberto(false); }} />
          </PopoverContent>
        </Popover>
        <Button type="button" variant="ghost" size="icon" autoLock={false} className="h-9 w-9 shrink-0 rounded-l-none"
          aria-label="Próximo mês" onClick={() => mover(1)}><ChevronRight /></Button>
      </div>
    </div>
  );
}
