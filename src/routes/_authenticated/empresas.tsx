import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { createFileRoute } from "@tanstack/react-router";
import { DataTable, type Column } from "@/components/data-table/DataTable";
import { FilterInput, FilterMultiSelect, FilterSelect } from "@/components/data-table/FilterField";
import { StatusBadge } from "@/components/data-table/StatusBadge";
import { EmpresaSheet } from "@/components/empresas/EmpresaSheet";
import { ExpurgoEmpresaDialog } from "@/components/empresas/ExpurgoEmpresaDialog";
import { rowId, useDeleteRecord, useSaveRecord, useTableRows } from "@/lib/crud";
import { pick, type Row } from "@/lib/row";
import { usePagePermissions, subtabKind } from "@/hooks/usePagePermissions";
import { secoesComPermissao } from "@/lib/secoes-permissao";
import { passaClassificacao, SEM_CLASSIFICACAO } from "@/lib/filtro-classificacao";
import { caminhoClassificacao, useClassificacoes } from "@/components/parceiros/ClassificacaoField";
import { formatCpfCnpj, formatPhoneDisplay, matchesAny } from "@/lib/input-masks";
import { tabelaLeitura } from "@/lib/procedures-lista";
import { useSubmenuAbas } from "@/hooks/useMenu";
import { ehTelaDaEmpresa } from "@/lib/empresa-equipe";
import { SUBMENU_REGISTRY } from "@/lib/submenu-registry";

export const Route = createFileRoute("/_authenticated/empresas")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Empresas — ConectCon HUB" },
      { name: "description", content: "Empresas atendidas, instâncias vinculadas e campos personalizados." },
      { property: "og:title", content: "Empresas — ConectCon HUB" },
      {
        property: "og:description",
        content: "Empresas atendidas, instâncias vinculadas e campos personalizados.",
      },
    ],
  }),
  component: EmpresasPage,
});

const STATUS_OPTIONS = [
  { value: "todos", label: "Todos" },
  { value: "ativo", label: "Ativo" },
  { value: "inativo", label: "Inativo" },
];

function EmpresasPage() {
  const { isMaster, refreshUsuario } = useAuth();
  const { data: operadoras = [], isLoading: carregandoOp } = useTableRows("empresas");
  // Master enxerga também parceiros/condomínios (is_tenant = false) para poder promovê-los a operadora.
  const todas = useQuery({
    queryKey: ["table", "empresas", "todas-master"],
    enabled: isMaster,
    queryFn: async (): Promise<Row[]> => {
      const out: Row[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await tabelaLeitura("empresas").order("id").range(from, from + 999);
        if (error) throw error;
        out.push(...((data ?? []) as Row[]));
        if ((data ?? []).length < 1000) break;
      }
      return out;
    },
  });
  const rows = isMaster && todas.data ? todas.data : operadoras;
  const isLoading = isMaster ? todas.isLoading : carregandoOp;
  const save = useSaveRecord("empresas");
  const perms = usePagePermissions("/empresas");
  const remove = useDeleteRecord("empresas");
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState<Row | null>(null);
  const [expurgo, setExpurgo] = useState<{ id: string; nome: string } | null>(null);
  const { data: funcoes = [] } = useTableRows("funcoes");
  const sections = useMemo(() => {
    const pai = funcoes.find((x) => String(pick(x, ["path"]) ?? "") === "/empresas" && !pick(x, ["funcoes_pai_id"]));
    const paiId = pai ? String(rowId(pai) ?? "") : "";
    const definidas = new Set(
      funcoes
        .filter((x) => paiId && String(pick(x, ["funcoes_pai_id"]) ?? "") === paiId && x["status"] !== false)
        .map((x) => subtabKind({ id: String(rowId(x) ?? ""), descricao: String(x["descricao"] ?? "") })),
    );
    const base = [
      { key: "dados", kind: "dados", label: "Dados" },
      { key: "instancias", kind: "instancias", label: "Instâncias" },
      { key: "campos", kind: "campos", label: "Campos" },
      { key: "etiquetas", kind: "etiquetas", label: "Etiquetas" },
      { key: "notas", kind: "notas", label: "Notas rápidas" },
      { key: "ia", kind: "ia", label: "Inteligência Artificial" },
      { key: "documentos", kind: "documentos", label: "Documentos" },
      { key: "email", kind: "email", label: "E-mail" },
    ];
    const paiPerms = { canRead: perms.canRead, canCreate: perms.canCreate, canUpdate: perms.canUpdate, canDelete: perms.canDelete };
    return secoesComPermissao(base, paiPerms, definidas, perms.subtabs.map((t) => ({ ...t, kind: subtabKind(t), label: t.descricao })));
  }, [funcoes, perms]);
  // Colaboradores, perfis, fluxos e pessoas liberados ao perfil abrem dentro da empresa escolhida.
  const abasEquipe = useSubmenuAbas("/empresas").filter((a) => ehTelaDaEmpresa(a.path) && SUBMENU_REGISTRY[a.path]);
  const [f, setF] = useState({ busca: "", status: "todos", tipo: "operadoras", classificacao: [] as string[] });
  const { data: classificacoes = [] } = useClassificacoes();

  const filtered = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesAny(
            [pick(row, ["nome"]), pick(row, ["cnpj_cpf"]), pick(row, ["telefone1"]), pick(row, ["telefone2"])],
            f.busca,
          ) &&
          (f.status === "todos" ||
            (f.status === "ativo" ? row["status"] === true : row["status"] === false)) &&
          passaClassificacao(f.classificacao, row["classificacao_id"]) &&
          (!isMaster || f.tipo === "todas" || (f.tipo === "operadoras" ? row["is_tenant"] !== false : row["is_tenant"] === false)),
      ),
    [rows, f, isMaster],
  );

  const columns: Column[] = [
    {
      key: "nome", header: "Nome", fields: ["nome"],
      render: (row) => (
        <span className="flex items-center gap-2">
          {String(pick(row, ["nome"], ""))}
          {isMaster && (row["is_tenant"] === false
            ? <Badge variant="outline">Parceiro / Condomínio</Badge>
            : <Badge variant="secondary">Operadora</Badge>)}
        </span>
      ),
    },
    {
      key: "documento",
      header: "CNPJ / CPF",
      fields: ["cnpj_cpf"],
      render: (row) => formatCpfCnpj(String(pick(row, ["cnpj_cpf"], ""))) || "—",
    },
    {
      key: "telefone",
      header: "Telefone",
      fields: ["telefone1"],
      render: (row) => formatPhoneDisplay(String(pick(row, ["telefone1"], ""))) || "—",
    },
    {
      key: "status",
      header: "Status",
      fields: ["status"],
      render: (row) => <StatusBadge value={row["status"]} />,
    },
  ];

  return (
    <>
      <DataTable
        title="Empresas"
        columns={columns}
        rows={filtered}
        loading={isLoading}
        getValue={(row, keys) => pick(row, keys)}
        rowKey={(row, i) => String(rowId(row) ?? i)}
        onAdd={
          perms.canCreate
            ? () => {
                setRecord(null);
                setOpen(true);
              }
            : undefined
        }
        onEdit={(row) => {
          setRecord(row);
          setOpen(true);
        }}
        editReadOnly={!perms.canUpdate}
        onDelete={
          isMaster
            ? (row) => setExpurgo({ id: String(rowId(row) ?? ""), nome: String(pick(row, ["nome"]) ?? "") })
            : perms.canDelete ? (row) => remove.mutate(row) : undefined
        }
        skipDeleteConfirm={isMaster}
        filters={
          <>
            <FilterInput
              label="Buscar"
              value={f.busca}
              onChange={(v) => setF({ ...f, busca: v })}
              placeholder="Nome, CNPJ/CPF ou telefone"
            />
            <FilterSelect
              label="Status"
              value={f.status}
              onChange={(v) => setF({ ...f, status: v })}
              options={STATUS_OPTIONS}
            />
            {isMaster && (
              <FilterSelect
                label="Tipo"
                value={f.tipo}
                onChange={(v) => setF({ ...f, tipo: v })}
                options={[
                  { value: "operadoras", label: "Operadoras" },
                  { value: "parceiros", label: "Parceiros / Condomínios" },
                  { value: "todas", label: "Todas" },
                ]}
              />
            )}
            <FilterMultiSelect
              label="Classificação"
              value={f.classificacao}
              onChange={(v) => setF({ ...f, classificacao: v })}
              options={[{ value: SEM_CLASSIFICACAO, label: "Sem Classificação" }, ...classificacoes.map((c) => ({ value: String(rowId(c)), label: caminhoClassificacao(classificacoes, rowId(c)) })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))]}
            />
          </>
        }
      />

      <EmpresaSheet
        open={open}
        onOpenChange={setOpen}
        empresa={record}
        saving={save.isPending}
        sections={sections}
        abasEquipe={abasEquipe}
        readOnly={record ? !perms.canUpdate : !perms.canCreate}
        onSave={(values) => save.mutate({ values, original: record }, {
          // Recarrega a empresa em uso: menu e recursos ligados no cadastro (ex.: Agentes) valem sem recarregar a página.
          onSuccess: () => { setOpen(false); refreshUsuario(); },
        })}
      />
      <ExpurgoEmpresaDialog alvo={expurgo} onClose={() => setExpurgo(null)} />
    </>
  );
}
