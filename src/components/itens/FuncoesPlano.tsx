import { useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTableRows } from "@/lib/crud";
import { alternarFuncao, alternarGrupo, filtrarNos, gruposFuncoesPlano } from "@/lib/plano-funcoes";

type Props = {
  value: ReadonlySet<string>;
  onChange: (value: Set<string>) => void;
  disabled?: boolean;
};

/** Telas que o serviço recorrente (plano) libera, separadas em Condomínios e Administradora. */
export function FuncoesPlano({ value, onChange, disabled }: Props) {
  const { data: funcoes = [], isLoading } = useTableRows("funcoes");
  const [busca, setBusca] = useState("");
  const grupos = useMemo(() => gruposFuncoesPlano(funcoes), [funcoes]);

  if (isLoading) return <p className="text-muted-foreground text-sm">Carregando funções…</p>;
  if (!grupos.length) return <p className="text-muted-foreground text-sm">Nenhuma função ativa cadastrada.</p>;

  return (
    <div className="space-y-4">
      <Input
        aria-label="Pesquisar função"
        placeholder="Pesquisar função ou tela…"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />
      {grupos.map((g) => {
        const nos = filtrarNos(g.nos, busca);
        const marcadas = g.nos.filter((n) => value.has(n.id)).length;
        return (
          <section key={g.vertical} aria-label={g.titulo} className="rounded-md border">
            <header className="bg-muted/40 flex flex-col gap-1 border-b px-3 py-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-2">
              <div className="min-w-0">
                <h4 className="truncate text-sm font-semibold">{g.titulo}</h4>
                <p className="text-muted-foreground text-xs">{marcadas} de {g.nos.length} liberadas</p>
              </div>
              <div className="-ml-2 flex shrink-0 gap-1 sm:ml-0">
                <Button type="button" variant="ghost" size="sm" disabled={disabled || marcadas === g.nos.length}
                  onClick={() => onChange(alternarGrupo(value, g, true))}>Marcar todas</Button>
                <Button type="button" variant="ghost" size="sm" disabled={disabled || marcadas === 0}
                  onClick={() => onChange(alternarGrupo(value, g, false))}>Limpar</Button>
              </div>
            </header>
            <div className="max-h-80 overflow-y-auto p-1">
              {nos.length === 0 && <p className="text-muted-foreground px-2 py-3 text-sm">Nenhuma função encontrada.</p>}
              {nos.map((n) => (
                <label key={n.id} className="hover:bg-muted flex cursor-pointer items-center gap-2 rounded py-1.5 pr-2 text-sm"
                  style={{ paddingLeft: `${0.5 + Math.min(n.depth, 3) * 1.25}rem` }}>
                  <Checkbox
                    checked={value.has(n.id)}
                    disabled={disabled}
                    onCheckedChange={(c) => onChange(alternarFuncao(value, n, c === true))}
                  />
                  <span className={`min-w-0 flex-1 truncate ${n.depth === 0 ? "font-medium" : ""}`}>{n.label}</span>
                  {n.path ? <span className="text-muted-foreground hidden max-w-[45%] shrink-0 truncate text-xs sm:inline">{n.path}</span> : null}
                </label>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
