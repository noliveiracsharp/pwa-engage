import { termo, termoNo } from "@/lib/i18n-termos";
import { useIdioma, tr } from "@/lib/i18n";
import { rotuloMenu } from "@/lib/i18n-menu";
import { useRouterState } from "@tanstack/react-router";
import { FilterBar } from "./FilterField";
import { useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ChevronsUpDown, Copy, Eye, GripVertical, MoreVertical, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { Row } from "@/lib/row";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { Checkbox } from "@/components/ui/checkbox";

export type Column = {
  key: string;
  header: string;
  /** Column name candidates in the database row. */
  fields: string[];
  sortable?: boolean;
  render?: (row: Row) => ReactNode;
  className?: string;
};

type Props = {
  title: string;
  columns: Column[];
  rows: Row[];
  loading?: boolean;
  filters?: ReactNode;
  getValue: (row: Row, fields: string[]) => unknown;
  /** Extra work for the "Atualizar" button (e.g. bank sync); without it the button reloads the data on screen, never the page. */
  onRefresh?: (() => Promise<unknown>) | undefined;
  /** Omit to hide the "Adicionar" button (no can_create). */
  onAdd?: (() => void) | undefined;
  /** Omit to hide the edit button (no can_update). */
  onEdit?: ((row: Row) => void) | undefined;
  editReadOnly?: boolean;
  /** When set, shows a duplicate button per row (can_create). */
  onDuplicate?: ((row: Row) => void) | undefined;
  /** When set, shows a delete button per row (can_delete). */
  onDelete?: ((row: Row) => void) | undefined;
  /** Skips the built-in confirm (the page shows its own dialog). */
  skipDeleteConfirm?: boolean;
  rowKey: (row: Row, index: number) => string;
  /** Enables drag-and-drop row reordering (active when no column sort is applied). */
  onReorder?: (ordered: Row[]) => void;
  rowDepth?: (row: Row) => number;
  rowHasChildren?: (row: Row) => boolean;
  rowExpanded?: (row: Row) => boolean;
  onToggleRow?: (row: Row) => void;
  /** When set, row actions collapse into a ⋮ menu with these items plus Editar/Excluir. */
  rowMenu?: (row: Row) => ReactNode;
  /** Per-row toggle of the built-in Editar/Excluir actions in the ⋮ menu. */
  rowActions?: (row: Row) => { edit: boolean; delete: boolean };
  /** Enables a checkbox per row (keys come from rowKey). */
  selection?: { selected: Set<string>; onChange: (s: Set<string>) => void } | undefined;
  /** Rendered above the table (e.g. bulk actions bar). */
  bulkBar?: ReactNode;
  /** Optional server-side pagination; existing tables keep their local behavior. */
  pagination?: {
    page: number; pageSize: number; total: number;
    sort: { key: string; dir: "asc" | "desc" };
    onPageChange: (page: number) => void;
    onPageSizeChange: (size: number) => void;
    onSortChange: (sort: { key: string; dir: "asc" | "desc" }) => void;
  };
};

export function DataTable({
  title,
  columns,
  rows,
  loading,
  filters,
  getValue,
  onRefresh,
  onAdd,
  onEdit,
  editReadOnly,
  onDelete,
  onDuplicate,
  skipDeleteConfirm,
  rowMenu,
  rowActions,
  rowKey,
  onReorder,
  rowDepth,
  rowHasChildren,
  rowExpanded,
  onToggleRow,
  selection,
  bulkBar,
  pagination,
}: Props) {
  const { t, idioma } = useIdioma();
  const caminho = useRouterState({ select: (s) => s.location.pathname });
  const [localSort, setLocalSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const sort = pagination?.sort ?? localSort;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(0);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const [atualizando, setAtualizando] = useState(false);
  const atualizar = async () => {
    if (atualizando) return;
    setAtualizando(true);
    try { await (onRefresh ? onRefresh() : queryClient.invalidateQueries()); } finally { setAtualizando(false); }
  };

  const sorted = useMemo(() => {
    if (pagination) return rows;
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const va = getValue(a, col.fields);
      const vb = getValue(b, col.fields);
      if (va === undefined || va === null) return 1;
      if (vb === undefined || vb === null) return -1;
      const na = Number(va);
      const nb = Number(vb);
      const cmp =
        !Number.isNaN(na) && !Number.isNaN(nb) && va !== "" && vb !== ""
          ? na - nb
          : String(va).localeCompare(String(vb), "pt-BR", { sensitivity: "base" });
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [rows, sort, columns, getValue, pagination]);

  const total = pagination?.total ?? sorted.length;
  const size = pagination?.pageSize ?? (pageSize || Math.max(total, 1));
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(pagination?.page ?? page, totalPages);
  const pageRows = pagination ? sorted : sorted.slice((current - 1) * size, current * size);
  const changePage = pagination?.onPageChange ?? setPage;
  const colSpan = columns.length + (onReorder ? 2 : 1) + (selection ? 1 : 0);
  const canDrag = Boolean(onReorder) && !sort;

  const handleDrop = (target: number) => {
    if (dragIndex === null || !onReorder || dragIndex === target) {
      setDragIndex(null);
      setDropIndex(null);
      return;
    }
    const next = [...sorted];
    const [moved] = next.splice(dragIndex, 1);
    if (!moved) {
      setDragIndex(null);
      setDropIndex(null);
      return;
    }
    next.splice(target, 0, moved);
    setDragIndex(null);
    setDropIndex(null);
    onReorder(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-foreground">{typeof title === "string" ? rotuloMenu(idioma, caminho, title) : title}</h1>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="outline" size="icon" className="size-11 sm:size-10" disabled={atualizando} aria-busy={atualizando}
            aria-label={t("acao.atualizar")} title={t("acao.atualizar")} onClick={() => void atualizar()}>
            <RefreshCw className={cn("h-4 w-4", atualizando && "animate-spin")} />
          </Button>
          {onAdd && (
            <Button onClick={onAdd}>
              <Plus className="mr-1 h-4 w-4" /> {t("acao.adicionar")}
            </Button>
          )}
        </div>
      </div>

      {filters && (
        <FilterBar className="grid gap-3 rounded-lg border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
          {filters}
        </FilterBar>
      )}

      {bulkBar}

      <div {...(canDrag ? { "data-arrastar-toque": "" } : {})} className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              {selection && (
                <TableHead className="w-10">
                  <Checkbox
                    aria-label={t("tabela.selecionarPagina")}
                    checked={pageRows.length > 0 && pageRows.every((r, i) => selection.selected.has(rowKey(r, i)))}
                    onCheckedChange={(v) => {
                      const n = new Set(selection.selected);
                      pageRows.forEach((r, i) => (v ? n.add(rowKey(r, i)) : n.delete(rowKey(r, i))));
                      selection.onChange(n);
                    }}
                  />
                </TableHead>
              )}
              {onReorder && <TableHead className="w-10" />}
              {columns.map((col) => (
                <TableHead
                  key={col.key}
                  className={col.className}
                  aria-sort={col.sortable === false ? undefined : sort?.key === col.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                >
                  {col.sortable === false ? (
                    termoNo(idioma, col.header)
                  ) : (
                    <button
                      type="button"
                      aria-label={typeof col.header === "string" ? t("tabela.ordenarPor", { campo: termo(idioma, col.header) }) : undefined}
                      className="inline-flex items-center gap-1 rounded-sm font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => {
                        const next: { key: string; dir: "asc" | "desc" } = { key: col.key, dir: sort?.key === col.key && sort.dir === "asc" ? "desc" : "asc" };
                        if (pagination) pagination.onSortChange(next);
                        else setLocalSort(next);
                      }}
                    >
                      {termoNo(idioma, col.header)}
                      {sort?.key === col.key ? (
                        sort.dir === "asc" ? (
                          <ArrowUp className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDown className="h-3.5 w-3.5" />
                        )
                      ) : (
                        <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
                      )}
                    </button>
                  )}
                </TableHead>
              ))}
              <TableHead className="w-px whitespace-nowrap text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow>
                <TableCell colSpan={colSpan} className="py-10 text-center text-muted-foreground">
                  Carregando…
                </TableCell>
              </TableRow>
            )}
            {!loading && pageRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={colSpan} className="py-10 text-center text-muted-foreground">
                  {t("tabela.nenhum")}
                </TableCell>
              </TableRow>
            )}
            {!loading &&
              pageRows.map((row, index) => {
                const globalIndex = (current - 1) * size + index;
                return (
                <TableRow
                  key={rowKey(row, index)}
                  draggable={canDrag}
                  onDragStart={canDrag ? () => setDragIndex(globalIndex) : undefined}
                  onDragOver={canDrag ? (e) => { e.preventDefault(); setDropIndex(globalIndex); } : undefined}
                  onDrop={canDrag ? () => handleDrop(globalIndex) : undefined}
                  onDragEnd={canDrag ? () => { setDragIndex(null); setDropIndex(null); } : undefined}
                  onClick={onEdit && rowActions?.(row).edit !== false ? (e) => {
                    const alvo = e.target as HTMLElement;
                    // Ignora cliques vindos de menus em portal e de controles dentro da linha.
                    if (!e.currentTarget.contains(alvo)) return;
                    if (alvo.closest("button,a,input,select,textarea,label,[role=checkbox],[role=menuitem],[role=combobox],[data-no-row-click]")) return;
                    if (window.getSelection()?.toString()) return;
                    onEdit(row);
                  } : undefined}
                  className={cn(
                    onEdit && rowActions?.(row).edit !== false && "cursor-pointer",
                    canDrag && "cursor-grab active:cursor-grabbing",
                    dragIndex === globalIndex && "opacity-50",
                    dropIndex === globalIndex && dragIndex !== null && dragIndex !== globalIndex && "border-t-2 border-primary",
                  )}
                >
                  {selection && (
                    <TableCell className="w-10">
                      <Checkbox
                        aria-label={t("tabela.selecionarRegistro")}
                        checked={selection.selected.has(rowKey(row, index))}
                        onCheckedChange={() => {
                          const k = rowKey(row, index);
                          const n = new Set(selection.selected);
                          if (n.has(k)) n.delete(k); else n.add(k);
                          selection.onChange(n);
                        }}
                      />
                    </TableCell>
                  )}
                  {onReorder && (
                    <TableCell className="w-10 text-muted-foreground">
                      <GripVertical className="h-4 w-4" />
                    </TableCell>
                  )}
                  {columns.map((col, columnIndex) => {
                    const content = col.render ? col.render(row) : ((getValue(row, col.fields) as ReactNode) ?? "—");
                    const depth = rowDepth?.(row) ?? 0;
                    const hasChildren = rowHasChildren?.(row) ?? false;
                    return (
                      <TableCell key={col.key} className={cn("whitespace-nowrap", col.className)}>
                        {columnIndex === 0 && rowDepth ? (
                          <div className="flex items-center" style={{ paddingInlineStart: `${depth * 24}px` }}>
                            {hasChildren && onToggleRow ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="mr-1 h-7 w-7 shrink-0"
                                aria-label={rowExpanded?.(row) ? "Recolher itens filhos" : "Expandir itens filhos"}
                                aria-expanded={rowExpanded?.(row) ?? false}
                                onClick={() => onToggleRow(row)}
                              >
                                {rowExpanded?.(row) ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </Button>
                            ) : (
                              <span className="mr-1 block h-7 w-7 shrink-0" />
                            )}
                            <span>{content}</span>
                          </div>
                        ) : (
                          content
                        )}
                      </TableCell>
                    );
                  })}
                  <TableCell className="text-right">
                    {(rowMenu || onEdit || onDuplicate || onDelete) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={t("acao.acoes")} title={t("acao.acoes")}>
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-60">
                          {rowMenu?.(row)}
                          {rowMenu && ((onEdit && rowActions?.(row).edit !== false) || onDuplicate || (onDelete && rowActions?.(row).delete !== false)) && <DropdownMenuSeparator />}
                          {onEdit && rowActions?.(row).edit !== false && (
                            <DropdownMenuItem onClick={() => onEdit(row)}>
                              {editReadOnly ? <Eye className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
                              {editReadOnly ? t("acao.visualizar") : t("acao.editar")}
                            </DropdownMenuItem>
                          )}
                          {onDuplicate && (
                            <DropdownMenuItem onClick={() => onDuplicate(row)}>
                              <Copy className="h-4 w-4" />
                              Duplicar
                            </DropdownMenuItem>
                          )}
                          {onDelete && rowActions?.(row).delete !== false && (
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onClick={async () => {
                                if (skipDeleteConfirm || await confirmar(t("msg.excluirRegistro"))) onDelete(row);
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                              {t("acao.excluir")}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TableCell>
                </TableRow>
                );
              })}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>{t("tabela.linhasPorPagina")}</span>
          <Select
            value={String(pagination?.pageSize ?? pageSize)}
            onValueChange={(v) => {
              if (pagination) { pagination.onPageSizeChange(Number(v)); return; }
              setPageSize(Number(v));
              setPage(1);
            }}
          >
            <SelectTrigger className="h-8 w-24" aria-label={t("tabela.linhasPorPagina")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(pagination ? [10, 50, 100] : [10, 50, 100, 0]).map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n || t("filtro.todos")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <span role="status" aria-live="polite">
            {loading ? t("msg.carregando") : <>{total === 0 ? 0 : (current - 1) * size + 1}–{Math.min(current * size, total)} {t("tabela.de")} {total}<span className="sr-only"> registros</span></>}
          </span>
          <Button variant="outline" size="sm" disabled={current <= 1 || !!pagination && loading} onClick={() => changePage(current - 1)}>
            {t("tabela.anterior")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={current >= totalPages || !!pagination && loading}
            onClick={() => changePage(current + 1)}
          >
            {t("tabela.proxima")}
          </Button>
        </div>
      </div>
    </div>
  );
}
