import { consultaPorProcedure } from "@/lib/consulta-rpc";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/data-table/DataTable";
import { FilterInput } from "@/components/data-table/FilterField";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RecordSheet, type Field } from "@/components/data-table/RecordSheet";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { rowId, text, useDeleteRecord, useSaveRecord } from "@/lib/crud";
import { ESCOPO_EMPRESA, ESCOPO_MODELOS, useCondominiosDaEmpresa, usePerfisDoEscopo } from "@/hooks/useEscopoPerfis";
import { matchesAny } from "@/lib/input-masks";
import { pick, type Row } from "@/lib/row";
import {
  ROTULO_VERTICAL, ehModeloPerfil, empresaSemPerfis, modelosAImportar, perfisDaEmpresa, podeAlterarPerfil, verticalDoPerfil,
} from "@/lib/perfil-vertical";
import { useAuth } from "@/hooks/useAuth";
import { usePagePermissions } from "@/hooks/usePagePermissions";
import { toast } from "sonner";
import { useAudit } from "@/lib/audit";

const fields: Field[] = [
  { fields: ["descricao"], label: "Descrição", full: true },
  { fields: ["ordem"], label: "Nível (ordem)", type: "number" },
  {
    fields: ["vertical"], label: "Vertical", type: "select",
    options: [{ value: "condominio", label: ROTULO_VERTICAL.condominio }, { value: "geral", label: ROTULO_VERTICAL.geral }],
  },
  { fields: ["status"], label: "Perfil ativo", type: "boolean" },
  { fields: ["is_gestor"], label: "Perfil de gestão (vê Ofertas, comissões, reembolsos, Atendimentos, projetos e tarefas de toda a equipe e aprova reembolsos)", type: "boolean", full: true },
];

const SCRIPT = "conectcon-perfis-por-empresa-padroes.sql";

/** Cadastro de perfis por empresa e por condomínio; permissões vêm da função /perfil (tabela menu). */
export function PerfisTab() {
  const perms = usePagePermissions("/perfil");
  const queryClient = useQueryClient();
  const save = useSaveRecord("perfil");
  const remove = useDeleteRecord("perfil");
  const { usuario, isMaster } = useAuth();
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState<Row | null>(null);
  const [busca, setBusca] = useState("");
  const [escopo, setEscopo] = useState(ESCOPO_EMPRESA);
  const [importando, setImportando] = useState(false);
  const [criando, setCriando] = useState(false);
  const { usuarioId } = useAudit();
  const condominios = useCondominiosDaEmpresa();
  const { perfis: rows, carregando: isLoading, condominio, alvoId: empresaId, vertical } = usePerfisDoEscopo(escopo);
  const verModelos = isMaster && escopo === ESCOPO_MODELOS;
  const escopos = useMemo(
    () => [
      { value: ESCOPO_EMPRESA, label: "Esta empresa" },
      ...(isMaster ? [{ value: ESCOPO_MODELOS, label: "Modelos do sistema" }] : []),
      ...condominios,
    ],
    [isMaster, condominios],
  );

  const { data: minhaOrdem } = useQuery({
    queryKey: ["perfil-minha-ordem", text(pick(usuario, ["perfil_id", "id_perfil"]))],
    enabled: !isMaster && Boolean(pick(usuario, ["perfil_id", "id_perfil"])),
    queryFn: async () => {
      const { data } = await consultaPorProcedure(supabase, "perfil", () => supabase
        .from("perfil"))
        .select("ordem")
        .eq("id", pick(usuario, ["perfil_id", "id_perfil"]) as never)
        .maybeSingle();
      return Number((data as Row | null)?.["ordem"] ?? 0);
    },
  });

  const semProprios = empresaSemPerfis(rows, empresaId, vertical);
  const faltam = useMemo(
    () => modelosAImportar(rows, empresaId, vertical).filter((p) => isMaster || minhaOrdem === undefined || Number(p["ordem"] ?? 0) >= minhaOrdem),
    [rows, empresaId, vertical, isMaster, minhaOrdem],
  );
  const podeImportar = (isMaster || perms.canCreate) && empresaId !== undefined && faltam.length > 0 && !verModelos;
  const podeAlterar = (r: Row) => podeAlterarPerfil(r, rows, empresaId, isMaster);

  const filtered = useMemo(
    () =>
      (verModelos ? rows.filter(ehModeloPerfil) : perfisDaEmpresa(rows, empresaId, { vertical }))
        .filter((r) => matchesAny([pick(r, ["descricao"])], busca))
        .sort((a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0)),
    [rows, busca, empresaId, vertical, verModelos],
  );

  const columns: Column[] = [
    { key: "descricao", header: "Descrição", fields: ["descricao"] },
    { key: "ordem", header: "Nível", fields: ["ordem"] },
    { key: "vertical", header: "Vertical", fields: ["vertical"], render: (r) => ROTULO_VERTICAL[verticalDoPerfil(r)] },
    {
      key: "empresa_id", header: "Escopo", fields: ["empresa_id"],
      render: (r) => (r["empresa_id"] ? (condominio ? "Deste condomínio" : "Desta empresa") : "Modelo do sistema"),
    },
    { key: "is_gestor", header: "Gestor", fields: ["is_gestor"], render: (r) => (r["is_gestor"] === true ? "Sim" : r["is_gestor"] === false ? "Não" : "—") },
    { key: "status", header: "Situação", fields: ["status"], render: (r) => (r["status"] === false ? "Inativo" : "Ativo") },
  ];

  const importar = async () => {
    if (empresaId === undefined || importando) return;
    const nomes = faltam.map((p) => text(pick(p, ["descricao"]))).join(", ");
    const ok = await confirmar({
      title: "Importar perfis padrão",
      description: `Serão criados para ${condominio ? "este condomínio" : "esta empresa"}, já com as permissões de fábrica: ${nomes}. Depois você pode ajustar ou excluir cada um sem afetar os demais.`,
      confirmText: "Importar",
    });
    if (!ok) return;
    setImportando(true);
    const { data, error } = await supabase.rpc("fn_perfis_importar_padroes" as never, { p_empresa: empresaId, p_vertical: vertical } as never);
    setImportando(false);
    if (error) {
      const e = error as { code?: string; message: string };
      toast.error(
        e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message)
          ? `Rode o script ${SCRIPT} no SQL Editor para ativar a importação.`
          : e.message,
      );
      return;
    }
    const criados = Number((data as Row | null)?.["criados"] ?? 0);
    await Promise.all(["perfil", "menu"].map((t) => queryClient.invalidateQueries({ queryKey: ["table", t] })));
    if (criados > 0) toast.success(`${criados} perfil(is) importado(s) com as permissões padrão.`);
    else toast.info("Todos os perfis padrão já existem aqui.");
  };

  const handleSave = (values: Row) => {
    const ordem = Number(values["ordem"]);
    if (!(ordem > 0)) {
      toast.error("Informe um nível maior que zero.");
      return;
    }
    if (!isMaster && minhaOrdem !== undefined && ordem < minhaOrdem) {
      toast.error("Você não pode cadastrar um perfil acima do seu nível.");
      return;
    }
    // Banco sem a coluna (script do perfil gestor ainda não rodado): não envia o campo, para não travar o cadastro.
    if (!rows.some((r) => "is_gestor" in r)) delete values["is_gestor"];
    if (record) {
      save.mutate({ values: { ...values, ordem }, original: record }, { onSuccess: () => { setOpen(false); setRecord(null); } });
      return;
    }
    void criar({ ...values, ordem });
  };

  // Perfil novo nasce no escopo escolhido: empresa ativa, condomínio ou, para o Master, modelo do sistema (sem empresa).
  const criar = async (values: Row) => {
    if (!verModelos && empresaId === undefined) return;
    setCriando(true);
    const { error } = await supabase.from("perfil").insert({
      ...(condominio ? { vertical } : {}),
      ...values,
      empresa_id: verModelos ? null : empresaId,
      ...(usuarioId !== undefined ? { alterado_por: usuarioId } : {}),
    } as never);
    setCriando(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["table", "perfil"] });
    toast.success("Registro salvo com sucesso.");
    setOpen(false);
    setRecord(null);
  };

  if (!perms.loading && !perms.canRead) {
    return <p className="text-muted-foreground p-4 text-sm">Sem permissão para visualizar perfis.</p>;
  }

  return (
    <>
      {semProprios && !verModelos && !isLoading && (
        <div role="status" className="mb-3 grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-dashed p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {condominio ? "Este condomínio ainda não tem perfis próprios." : "Esta empresa ainda não tem perfis próprios."}
            </p>
            <p className="text-muted-foreground text-xs">
              Importe os perfis padrão para começar com as permissões de fábrica e ajustar à vontade, sem afetar
              {condominio ? " outros condomínios." : " outras empresas."}
            </p>
          </div>
          {podeImportar && (
            <Button onClick={importar} disabled={importando} className="w-full sm:w-auto">
              <Download className="mr-1 size-4" /> {importando ? "Importando…" : "Importar perfis padrão"}
            </Button>
          )}
        </div>
      )}
      {(escopos.length > 1 || (podeImportar && !semProprios)) && (
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end">
          {escopos.length > 1 && (
            <div className="w-full min-w-0 space-y-1.5 sm:max-w-sm">
              <Label htmlFor="perfis-escopo">Perfis de</Label>
              <Select value={escopo} onValueChange={setEscopo}>
                <SelectTrigger id="perfis-escopo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {escopos.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {podeImportar && !semProprios && (
            <Button variant="outline" className="w-full sm:w-auto" onClick={importar} disabled={importando}>
              <Download className="mr-1 size-4" /> {importando ? "Importando…" : "Importar perfis padrão"}
            </Button>
          )}
        </div>
      )}
      <DataTable
        title="Perfis"
        columns={columns}
        rows={filtered}
        loading={isLoading}
        getValue={(row, keys) => pick(row, keys)}
        rowKey={(row, i) => String(rowId(row) ?? i)}
        onAdd={perms.canCreate ? () => { setRecord(null); setOpen(true); } : undefined}
        onEdit={(row) => { setRecord(row); setOpen(true); }}
        editReadOnly={!perms.canUpdate}
        onDelete={perms.canDelete ? (row) => remove.mutate(row) : undefined}
        rowActions={(row) => ({ edit: true, delete: podeAlterar(row) })}
        filters={<FilterInput label="Buscar" value={busca} onChange={setBusca} placeholder="Descrição" />}
      />
      <RecordSheet
        auditTable="perfil"
        open={open}
        onOpenChange={setOpen}
        title={record ? "Editar perfil" : verModelos ? "Novo modelo de perfil" : "Novo perfil"}
        description={
          record && !podeAlterar(record)
            ? "Modelo do sistema: somente o perfil Master pode alterar."
            : "Quanto menor o nível, maior a hierarquia. Sem a gestão ligada, o perfil vê só as Ofertas em que é o vendedor ou que criou."
        }
        fields={fields}
        record={record}
        readOnly={record ? !perms.canUpdate || !podeAlterar(record) : !perms.canCreate}
        saving={save.isPending || criando}
        onSave={handleSave}
      />
    </>
  );
}
