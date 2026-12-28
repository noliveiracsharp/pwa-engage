import { origemPublica } from "@/lib/dominio-publico";
import { tabelaLeitura } from "@/lib/procedures-lista";
import { Fragment, useEffect, useMemo, useState } from "react";
import { fetchCnpj } from "@/lib/cnpj";
import { nomeProprio } from "@/lib/nome-proprio";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Code, Inbox, Loader2, Pencil, Plus, QrCode, RotateCcw, Search, Trash2, Unplug, UserCog, Webhook } from "lucide-react";
import { digitsOnly } from "@/lib/input-masks";
import { useServerFn } from "@tanstack/react-start";
import { QrCodeDialog } from "@/components/empresas/QrCodeDialog";
import { WidgetChatDialog } from "@/components/empresas/WidgetChatDialog";
import { configurarWebhookZapi, desconectarWhatsApp, reiniciarZapi } from "@/lib/zapi.functions";
import { PerfilWhatsAppDialog } from "@/components/empresas/PerfilWhatsAppDialog";
import { QrComercialDialog } from "@/components/empresas/QrComercialDialog";
import { WebhookDetalhesDialog } from "@/components/empresas/WebhookDetalhesDialog";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { DocumentosButton } from "@/components/documentos/DocumentosPainel";
import { ContatosPainel } from "@/components/contatos/ContatosButton";
import { ClassificacaoField, useClassificacoes } from "@/components/parceiros/ClassificacaoField";
import { GestaoCondominial, ehCondominio } from "@/components/empresas/GestaoCondominial";
import { IaConfigPainel } from "@/components/financeiro/IaConfigDialog";
import { EmpresaEmailPainel } from "@/components/empresas/EmpresaEmailPainel";
import { FocusNfeSync } from "@/components/empresas/FocusNfeSync";
import { useAudit } from "@/lib/audit";
import { AuthEscopoEmpresa, useAuth } from "@/hooks/useAuth";
import { ConteudoAbaFilha } from "@/components/layout/SubmenuTabs";
import { escopoEquipe } from "@/lib/empresa-equipe";
import { rowId, useTableRows } from "@/lib/crud";
import { TODOS_QUADROS } from "@/lib/etiquetas";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { PhotoUpload } from "@/components/data-table/PhotoUpload";
import { PhoneInput } from "@/components/data-table/PhoneInput";
import { DocumentInput } from "@/components/data-table/DocumentInput";
import { IconPicker } from "@/components/data-table/IconPicker";
import { getIcon } from "@/components/layout/icon-map";
import { supabase } from "@/integrations/supabase/client";
import { TextoWhatsApp } from "@/components/atendimentos/TextoWhatsApp";
import { idColumn, text } from "@/lib/crud";
import { SortableList, useSortableRow, salvarOrdem, proximaOrdem } from "@/lib/reorder";
import { pick, type Row } from "@/lib/row";
import { isCompletePhone, isValidCpfCnpj } from "@/lib/input-masks";
import { formatPhoneDisplay } from "@/lib/input-masks";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { coordNum, geocodificar, gpsNavegador } from "@/lib/geocodificacao";
import { LocateFixed, MapPin } from "lucide-react";

type EmpresaField = {
  key: string;
  label: string;
  full?: boolean;
  type?: "text" | "boolean" | "photo" | "tel" | "document" | "select" | "color" | "favicon" | "classificacao" | "money";
  /** Sub-aba do formulário onde o campo aparece. */
  grupo?: "gerais" | "endereco" | "fiscal" | "wl" | "gestao";
  /** Vazio grava null. */
  nul?: boolean;
  options?: Array<{ value: string; label: string }>;
  numeric?: boolean;
  fiscal?: boolean;
  /** Campo de white label: vazio grava null (volta ao padrão). */
  wl?: boolean;
  /** Coordenada geográfica (decimal). */
  coord?: boolean;
};

export const EMPRESA_FIELDS: EmpresaField[] = [
  { key: "tipo_pessoa", label: "Tipo de pessoa", grupo: "gerais", type: "select", options: [{ value: "Jurídica", label: "Jurídica" }, { value: "Física", label: "Física" }] },
  { key: "cnpj_cpf", label: "CNPJ / CPF", grupo: "gerais", type: "document" },
  { key: "status", label: "Status", grupo: "gerais", type: "boolean" },
  { key: "is_tenant", label: "Empresa operadora (usa o sistema com equipe e login próprios)", grupo: "gerais", type: "boolean", full: true },
  { key: "compartilhar_catalogo_filiais", label: "Compartilhar catálogo com filiais", grupo: "gerais", type: "boolean", full: true },
  { key: "usa_agentes", label: "Usa Agentes de Diagnóstico (servidores locais dos condomínios atendidos)", grupo: "gerais", type: "boolean", full: true },
  { key: "nome", label: "Razão social / Nome", grupo: "gerais", full: true },
  { key: "titulo", label: "Nome fantasia (título exibido)", grupo: "gerais", full: true },
  { key: "classificacao_id", label: "Classificação", grupo: "gerais", type: "classificacao", full: true, nul: true },
  { key: "tipo_gestao", label: "Tipo de gestão", grupo: "gestao", nul: true },
  { key: "administradora_id", label: "Administradora", grupo: "gestao", nul: true },
  { key: "facilities_id", label: "Facilities / Portaria", grupo: "gestao", nul: true },
  { key: "telefone1", label: "Telefone 1", grupo: "gerais", type: "tel" },
  { key: "telefone2", label: "Telefone 2", grupo: "gerais", type: "tel" },
  { key: "cep", label: "CEP", grupo: "endereco", nul: true },
  { key: "endereco", label: "Logradouro", grupo: "endereco", full: true },
  { key: "numero", label: "Número", grupo: "endereco", nul: true },
  { key: "complemento", label: "Complemento", grupo: "endereco", nul: true },
  { key: "bairro", label: "Bairro", grupo: "endereco", nul: true },
  { key: "cidade", label: "Cidade", grupo: "endereco", nul: true },
  { key: "uf", label: "UF", grupo: "endereco", nul: true },
  { key: "latitude", label: "Latitude", grupo: "endereco", coord: true },
  { key: "longitude", label: "Longitude", grupo: "endereco", coord: true },
  { key: "logo", label: "Logo", grupo: "wl", type: "photo", full: true },
  { key: "logo_escuro", label: "Logo — modo escuro", grupo: "wl", type: "photo", full: true },
  { key: "login_imagem", label: "Imagem da tela de login", grupo: "wl", type: "photo", full: true },
  { key: "site_url", label: "URL / site da empresa", grupo: "wl", full: true, wl: true },
  { key: "slug", label: "Endereço exclusivo (conectcon.app/endereco) — minúsculas, números e hífen", grupo: "wl", full: true, wl: true },
  { key: "cor_primaria_claro", label: "Cor primária — modo claro", grupo: "wl", type: "color", wl: true },
  { key: "cor_primaria_escuro", label: "Cor primária — modo escuro", grupo: "wl", type: "color", wl: true },
  { key: "favicon", label: "Favicon (ícone da aba)", grupo: "wl", type: "favicon", full: true, wl: true },
  { key: "situacao_cadastral", label: "Situação cadastral (Receita)", grupo: "fiscal", nul: true },
  { key: "natureza_juridica", label: "Natureza jurídica", grupo: "fiscal", nul: true },
  { key: "porte", label: "Porte", grupo: "fiscal", nul: true },
  { key: "capital_social", label: "Capital social (R$)", grupo: "fiscal", type: "money" },
  { key: "opcao_pelo_simples", label: "Optante pelo Simples", grupo: "fiscal", type: "boolean" },
  { key: "opcao_pelo_mei", label: "MEI", grupo: "fiscal", type: "boolean" },
  { key: "cnae_principal_codigo", label: "CNAE principal (código)", grupo: "fiscal", nul: true },
  { key: "cnae_principal_descricao", label: "CNAE principal (descrição)", grupo: "fiscal", full: true, nul: true },
  { key: "inscricao_estadual", label: "Inscrição Estadual (IE)", fiscal: true },
  { key: "inscricao_municipal", label: "Inscrição Municipal (IM)", fiscal: true },
  {
    key: "crt",
    label: "Regime tributário (CRT)",
    type: "select",
    fiscal: true,
    full: true,
    options: [
      { value: "1", label: "1 - Simples Nacional" },
      { value: "2", label: "2 - Simples Nacional (excesso de sublimite)" },
      { value: "3", label: "3 - Regime Normal (Presumido/Real)" },
      { value: "4", label: "4 - MEI" },
    ],
  },
  { key: "codigo_ibge", label: "Código IBGE do município", fiscal: true },
  {
    key: "ambiente_fiscal",
    label: "Ambiente de emissão",
    type: "select",
    fiscal: true,
    options: [
      { value: "homologacao", label: "Homologação (testes)" },
      { value: "producao", label: "Produção" },
    ],
  },
  { key: "serie_nfe", label: "Série NF-e", fiscal: true },
  { key: "numero_nfe_atual", label: "Último número NF-e", fiscal: true, numeric: true },
  { key: "serie_nfse", label: "Série NFS-e", fiscal: true },
  { key: "numero_nfse_atual", label: "Último número NFS-e", fiscal: true, numeric: true },
];

type ChildColumn = { key: string; label: string; type?: "text" | "boolean" | "select" | "tel" | "icon" | "color" | "whatsapp"; options?: string[]; optionLabels?: Record<string, string>; showIf?: (d: Record<string, string>) => boolean; required?: boolean; numeric?: boolean; nullable?: boolean };

type ChildConfig = {
  table: string;
  title: string;
  empty: string;
  columns: ChildColumn[];
  /** Quando true, as linhas são ordenadas por `ordem` e podem ser reordenadas arrastando. */
  sortable?: boolean;
  /** Quando true, o formulário abre em painel lateral à direita. */
  sheet?: boolean;
};

/** Linha arrastável: aplica ref/estilo do dnd-kit e exibe a alça à esquerda. */
function SortableRowWrap({ rowId, disabled, children }: { rowId: string; disabled: boolean; children: React.ReactNode }) {
  const { setNodeRef, style, handle } = useSortableRow(rowId, disabled);
  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-1">
      {handle}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const notChat = (d: Record<string, string>) => d["tipo"] !== "chat";

export const INSTANCIAS: ChildConfig = {
  table: "empresas_instancias",
  title: "Instâncias",
  empty: "Nenhuma instância vinculada.",
  columns: [
    { key: "nome", label: "Nome" },
    { key: "tipo", label: "Tipo", type: "select", options: ["whatsapp", "instagram", "telegram", "chat"] },
    { key: "telefone", label: "Telefone", type: "tel" },
    { key: "provedor", label: "Provedor", showIf: notChat },
    { key: "instance_id", label: "ID da instância", showIf: notChat },
    { key: "url", label: "URL", showIf: notChat },
    { key: "token", label: "Token", showIf: notChat },
    { key: "client_token", label: "Client token", showIf: notChat },
    {
      key: "tipo_envio",
      label: "Tipo de envio",
      type: "select",
      options: ["zapi_direto", "n8n_webhook"],
      optionLabels: { zapi_direto: "Enviar diretamente via API da Z-API", n8n_webhook: "Rotear envio via Webhook do n8n / Workflow" },
      showIf: notChat,
    },
    { key: "n8n_webhook_url", label: "URL Webhook n8n", showIf: (d) => notChat(d) && d["tipo_envio"] === "n8n_webhook", required: true },
    {
      key: "finalidade",
      label: "Finalidade",
      type: "select",
      options: ["ambos", "atendimento", "notificacoes"],
      optionLabels: {
        atendimento: "Atendimento geral (robô e CRM)",
        notificacoes: "Notificações do sistema (cotações, ofertas, cobranças)",
        ambos: "Ambos (atendimento e notificações)",
      },
      showIf: notChat,
    },
    { key: "icone", label: "Ícone", type: "icon" },
    { key: "permitir_colaboradores", label: "Permitir atendimento de colaboradores", type: "boolean", showIf: notChat },
    { key: "agente_crm", label: "Agente Comercial IA (colaboradores registram no CRM)", type: "boolean", showIf: notChat },
    { key: "status", label: "Status", type: "boolean" },
  ],
  sheet: true,
};

const CAMPOS: ChildConfig = {
  table: "empresas_camposperson",
  title: "Campos personalizados",
  empty: "Nenhum campo personalizado.",
  sortable: true,
  columns: [
    {
      key: "template",
      label: "Template (onde o campo aparece)",
      type: "select",
      options: ["geral", "ofertas", "pessoas", "atendimento"],
      optionLabels: { geral: "Geral (todos os módulos)", ofertas: "Ofertas", pessoas: "Pessoas / Contatos", atendimento: "Suporte / Atendimento" },
    },
    { key: "label", label: "Label (exibido na tela)", required: true },
    { key: "chave", label: "Chave técnica (ex: matricula_convenio)", required: true },
    {
      key: "tipo",
      label: "Tipo",
      type: "select",
      options: ["texto", "select", "checkbox", "radio"],
      optionLabels: { texto: "Texto", select: "Seleção (lista)", checkbox: "Checkbox (sim/não)", radio: "Radio button" },
    },
    { key: "valor", label: "Valor padrão / opções separadas por vírgula" },
  ],
};

const ETIQUETAS: ChildConfig = {
  table: "etiquetas",
  title: "Etiquetas",
  empty: "Nenhuma etiqueta cadastrada.",
  columns: [
    { key: "descricao", label: "Descrição" },
    { key: "cor_hex", label: "Cor", type: "color" },
    { key: "status", label: "Status", type: "boolean" },
  ],
};

const NOTAS: ChildConfig = {
  table: "empresas_notasrapidas",
  title: "Notas rápidas",
  empty: "Nenhuma nota rápida cadastrada.",
  columns: [{ key: "atalho", label: "Atalho" }, { key: "descricao", label: "Descrição", type: "whatsapp" }],
};

type ChildPerms = { canCreate: boolean; canUpdate: boolean; canDelete: boolean };
const FULL: ChildPerms = { canCreate: true, canUpdate: true, canDelete: true };

export function ChildTable({ config, empresa, perms = FULL }: { config: ChildConfig; empresa: Row | null; perms?: ChildPerms }) {
  const queryClient = useQueryClient();
  const empresaId = empresa ? empresa[idColumn(empresa)] : undefined;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const [qrInst, setQrInst] = useState<Row | null>(null);
  const [widgetInst, setWidgetInst] = useState<Row | null>(null);
  const desconectarFn = useServerFn(desconectarWhatsApp);
  const webhookFn = useServerFn(configurarWebhookZapi);
  const reiniciarFn = useServerFn(reiniciarZapi);
  const [perfilInst, setPerfilInst] = useState<Row | null>(null);
  const [qrComercial, setQrComercial] = useState<Row | null>(null);
  const [webhookInst, setWebhookInst] = useState<Row | null>(null);

  const { data: rows = [], isError } = useQuery({
    queryKey: ["child", config.table, text(empresaId)],
    enabled: Boolean(empresaId),
    retry: false,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await tabelaLeitura(config.table).eq("empresa_id", empresaId);
      if (error) throw error;
      return ((data ?? []) as Row[]).filter((row) => text(pick(row, ["empresa_id"])) === text(empresaId));
    },
  });

  if (!empresaId) {
    return <p className="text-sm text-muted-foreground">Salve a empresa para gerenciar {config.title.toLowerCase()}.</p>;
  }
  if (isError) {
    return <p className="text-sm text-muted-foreground">Não foi possível carregar {config.title.toLowerCase()}.</p>;
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["child", config.table, text(empresaId)] });

  const ordered = config.sortable
    ? [...rows].sort((a, b) => (Number(a["ordem"]) || 0) - (Number(b["ordem"]) || 0))
    : rows;

  const reorder = async (next: Row[]) => {
    queryClient.setQueryData(
      ["child", config.table, text(empresaId)],
      next.map((r, i) => ({ ...r, ordem: i })),
    );
    try {
      await salvarOrdem(config.table, next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a nova ordem.");
      refresh();
    }
  };

  const resetForm = () => {
    setDraft({});
    setEditing(null);
    setAdding(false);
  };

  const startEditing = (row: Row) => {
    const next: Record<string, string> = {};
    for (const col of config.columns) next[col.key] = text(pick(row, [col.key], ""));
    setDraft(next);
    setEditing(row);
  };

  const save = async () => {
    const isChat = config.table === "empresas_instancias" && draft["tipo"] === "chat";
    const phoneColumn = config.columns.find((column) => column.type === "tel");
    const phoneValue = phoneColumn ? draft[phoneColumn.key] ?? "" : "";
    if (phoneColumn && !(isChat && !digitsOnly(phoneValue)) && !isCompletePhone(phoneValue)) {
      toast.error(`${phoneColumn.label}: informe um telefone válido.`);
      return;
    }
    for (const col of config.columns) {
      if (col.required && (!col.showIf || col.showIf(draft)) && !(draft[col.key] ?? "").trim()) {
        toast.error(`${col.label}: campo obrigatório.`);
        return;
      }
    }
    const payload: Row = editing ? {} : { empresa_id: empresaId };
    for (const col of config.columns) {
      if (col.showIf && !col.showIf(draft)) continue;
      const value = draft[col.key] ?? "";
      if (value === "" && !editing) continue;
      if (col.type === "tel" && isChat && !digitsOnly(value)) continue;
      payload[col.key] = col.nullable && (value === "" || value === TODOS_QUADROS) ? null : col.type === "boolean" ? value === "true" : col.numeric ? (value === "" ? 0 : Number(value) || 0) : value;
    }
    if (isChat) payload["status_conexao"] = "conectado";
    if (config.sortable && !editing) payload["ordem"] = proximaOrdem(rows);
    const editingKey = editing ? idColumn(editing) : undefined;
    const response = editing && editingKey
      ? await supabase.from(config.table).update(payload as never).eq(editingKey, editing[editingKey] as never)
      : await supabase.from(config.table).insert(payload as never);
    const { error } = response;
    if (error) {
      toast.error(error.message);
      return;
    }
    resetForm();
    toast.success(editing ? "Registro atualizado." : "Registro adicionado.");
    refresh();
  };

  const remove = async (row: Row) => {
    const key = idColumn(row);
    const { error } = await supabase.from(config.table).delete().eq(key, row[key] as never);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Registro removido.");
    refresh();
  };

  // Liga o recebimento: aponta a Z-API para o ConectCon HUB (mensagens entram e os fluxos respondem).
  const ativarRecebimento = async (row: Row) => {
    const k = text(pick(row, ["webhook_token"]));
    if (!k) {
      toast.error("Rode o script atendeai-fluxos-motor.sql no banco para liberar o recebimento.");
      return;
    }
    // Endereço em uso (produção ou homologação); na prévia vale o oficial, único que responde ao recebimento.
    const origem = origemPublica();
    const url = `${origem}/api/public/zapi-webhook?k=${k}`;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    const clientToken = text(pick(row, ["client_token"]));
    const token = text(pick(row, ["token"])) || clientToken;
    const r = await webhookFn({ data: { instanceId: text(pick(row, ["instance_id"])), token, clientToken: clientToken || undefined, url } });
    if (r.ok) {
      const key = idColumn(row);
      const { error } = await supabase.from(config.table).update({ webhook_ativo: true } as never).eq(key, row[key] as never);
      if (error) toast.warning("Recebimento ativado, mas rode o script atendeai-webhook-ativo.sql para o botão ficar verde.");
      else toast.success("Recebimento ativado na Z-API. Endereço copiado.");
      refresh();
    } else toast.error(`A Z-API recusou (${r.message ?? ""}). O endereço foi copiado: cole em "Ao receber" no painel da Z-API.`);
  };

  const reiniciar = async (row: Row) => {
    const clientToken = text(pick(row, ["client_token"]));
    const token = text(pick(row, ["token"])) || clientToken;
    const r = await reiniciarFn({ data: { instanceId: text(pick(row, ["instance_id"])), token, clientToken: clientToken || undefined } });
    if (r.ok) toast.success("Instância reiniciada. Aguarde alguns segundos.");
    else toast.error(`Não foi possível reiniciar: ${r.message ?? ""}`);
  };

  const desconectar = async (row: Row) => {
    if (!await confirmar("Deseja desconectar este WhatsApp?")) return;
    const clientToken = text(pick(row, ["client_token"]));
    const token = text(pick(row, ["token"])) || clientToken;
    const r = await desconectarFn({ data: { instanceId: text(pick(row, ["instance_id"])), token, clientToken: clientToken || undefined } });
    if (!r.ok) {
      toast.error(`Não foi possível desconectar: ${r.message ?? ""}`);
      return;
    }
    const key = idColumn(row);
    const { error } = await supabase.from(config.table).update({ status_conexao: "desconectado" } as never).eq(key, row[key] as never);
    if (error) toast.error(error.message);
    else toast.success("WhatsApp desconectado.");
    refresh();
  };

  return (
    <div className="space-y-4">
      <div className="divide-y divide-border rounded-md border border-border">
        {ordered.length === 0 && <p className="p-3 text-sm text-muted-foreground">{config.empty}</p>}
        {(() => {
          const list = ordered.map((row, index) => {
          const iconValue = text(pick(row, ["icone"], ""));
          const Icon = getIcon(iconValue);
          const nomeValue = text(pick(row, ["nome"], ""));
          const rowKey = text(row[idColumn(row)] ?? index);
          const isInst = config.table === "empresas_instancias";
          const conectado = text(pick(row, ["status_conexao"])).toLowerCase() === "conectado";
          const SECRETOS = ["token", "client_token"];
          const camposGrid = (
            <div className={isInst ? "grid min-w-0 gap-x-6 gap-y-3 rounded-md bg-muted/30 p-3 sm:grid-cols-2 lg:grid-cols-4" : "grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3"}>
              {config.columns
                .filter((col) => col.key !== "nome" && col.key !== "icone")
                .filter((col) => !isInst || !col.showIf || col.showIf(Object.fromEntries(Object.entries(row).map(([a, b]) => [a, text(b)]))))
                .map((col) => {
                  let colValue = text(pick(row, [col.key]));
                  if (isInst && SECRETOS.includes(col.key) && colValue.length > 8) colValue = `${colValue.slice(0, 4)}••••${colValue.slice(-4)}`;
                  const ColIcon = col.type === "icon" ? getIcon(colValue) : undefined;
                  return (
                    <div key={col.key} className="min-w-0">
                      <p className="text-xs text-muted-foreground">{col.label}</p>
                      {col.type === "boolean" ? (
                        <p className="truncate text-foreground">{row[col.key] === true ? "Ativo" : "Inativo"}</p>
                      ) : col.type === "tel" ? (
                        <p className="truncate text-foreground">{formatPhoneDisplay(colValue) || "—"}</p>
                      ) : col.type === "color" ? (
                        <div className="flex items-center gap-2 text-foreground">
                          {colValue ? <span className="h-4 w-4 shrink-0 rounded-full border border-border" style={{ backgroundColor: colValue }} /> : null}
                          <span className="truncate">{colValue || "—"}</span>
                        </div>
                      ) : col.type === "icon" ? (
                        <div className="flex items-center gap-2 text-foreground">
                          {colValue && ColIcon ? <ColIcon className="h-4 w-4" /> : null}
                          <span className="truncate">{colValue || "—"}</span>
                        </div>
                      ) : (
                        <p className="truncate text-foreground" title={isInst && SECRETOS.includes(col.key) ? undefined : colValue}>{(col.optionLabels?.[colValue] ?? colValue) || "—"}</p>
                      )}
                    </div>
                  );
                })}
            </div>
          );
          const rowContent = (
            <div className={isInst ? "flex flex-col gap-3 p-4 text-sm" : "flex items-start gap-3 p-3 text-sm"}>
              <div className={isInst ? "flex flex-wrap items-center gap-2" : "grid min-w-0 flex-1 gap-2"}>
                <div className="flex min-w-0 items-center gap-2">
                  {iconValue && <Icon className="h-5 w-5 shrink-0 text-primary" />}
                  {nomeValue && <p className="truncate font-semibold text-foreground">{nomeValue}</p>}
                  {isInst && conectado && (
                    <Badge className="bg-success text-success-foreground hover:bg-success">Conectado</Badge>
                  )}
                  {isInst && conectado && row["webhook_ativo"] === true && (
                    <Badge variant="outline" className="border-success text-success"><CheckCircle2 className="mr-1 h-3 w-3" /> Recebimento ativo</Badge>
                  )}
                </div>
                {!isInst && camposGrid}
              </div>
              {isInst && camposGrid}
              <div className={isInst ? "flex flex-wrap items-center gap-2 border-t border-border pt-3" : "flex shrink-0 flex-wrap items-center justify-end gap-2"}>
                {config.table === "empresas_instancias" && text(pick(row, ["tipo"])) === "chat" && (
                  <Button variant="outline" size="sm" className="h-9" onClick={() => setWidgetInst(row)}>
                    <Code className="mr-1 h-4 w-4" /> Widget do site
                  </Button>
                )}
                {config.table === "empresas_instancias" && text(pick(row, ["tipo"])) !== "chat" &&
                  (text(pick(row, ["status_conexao"])).toLowerCase() === "conectado" ? (
                    <>
                      {row["webhook_ativo"] !== true && (
                        <Button variant="outline" size="sm" className="h-9" onClick={() => void ativarRecebimento(row)} title="Faz as mensagens recebidas entrarem no ConectCon HUB e acionarem os fluxos">
                          <Inbox className="mr-1 h-4 w-4" /> Ativar recebimento
                        </Button>
                      )}
                      <Button variant="outline" size="sm" className="h-9" onClick={() => setWebhookInst(row)} title="Ver e sincronizar webhooks">
                        <Webhook className="mr-1 h-4 w-4" /> Webhooks
                      </Button>
                      <Button variant="outline" size="sm" className="h-9" onClick={() => setPerfilInst(row)} title="Nome, recado e foto do WhatsApp">
                        <UserCog className="mr-1 h-4 w-4" /> Perfil
                      </Button>
                      <Button variant="outline" size="sm" className="h-9" onClick={() => setQrComercial(row)} title="QR Code que pula o robô e vai direto ao Kanban escolhido">
                        <QrCode className="mr-1 h-4 w-4" /> QR Code de acesso
                      </Button>
                      <Button variant="outline" size="icon" className="h-9 w-9" aria-label="Reiniciar instância" title="Reiniciar instância" onClick={() => void reiniciar(row)}>
                        <RotateCcw className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" size="sm" className="h-9" onClick={() => void desconectar(row)}>
                        <Unplug className="mr-1 h-4 w-4" /> Desconectar
                      </Button>
                    </>
                  ) : text(pick(row, ["instance_id"])) && text(pick(row, ["client_token"])) ? (
                    <Button variant="outline" size="sm" className="h-9" onClick={() => setQrInst(row)}>
                      <QrCode className="mr-1 h-4 w-4" /> Conectar WhatsApp
                    </Button>
                  ) : null)}
                {perms.canUpdate && (
                  <Button variant="outline" size="icon" className="h-9 w-9" aria-label="Editar" onClick={() => startEditing(row)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                )}
                {perms.canDelete && (
                  <Button
                    variant="ghost"
                    size="icon" className="h-9 w-9"
                    aria-label="Remover"
                    onClick={async () => {
                      if (await confirmar("Deseja realmente excluir este registro?")) remove(row);
                    }}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                )}
              </div>
            </div>
          );
          return config.sortable ? (
            <SortableRowWrap key={rowKey} rowId={rowKey} disabled={!perms.canUpdate}>
              {rowContent}
            </SortableRowWrap>
          ) : (
            <Fragment key={rowKey}>{rowContent}</Fragment>
          );
        });
          return config.sortable ? (
            <SortableList rows={ordered} onReorder={(next) => void reorder(next)}>
              {list}
            </SortableList>
          ) : (
            list
          );
        })()}
      </div>

      {perms.canCreate && (
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus className="mr-1 h-4 w-4" /> Adicionar
          </Button>
        </div>
      )}

      {(() => {
      const formAberto = Boolean((editing && perms.canUpdate) || (!editing && adding && perms.canCreate));
      if (!formAberto && !config.sheet) return null;
      const corpo = (
      <>
      <div className="grid gap-3 sm:grid-cols-2">
        {config.columns.filter((col) => !col.showIf || col.showIf(draft)).map((col) => (
          <div key={col.key} className={col.type === "tel" || col.type === "whatsapp" ? "min-w-0 sm:col-span-2" : "min-w-0"}>
            <Label className="mb-1.5 block text-xs">{col.label}</Label>
            {col.type === "boolean" ? (
              <div className="flex h-10 items-center justify-between gap-3 rounded-md border bg-background px-3 py-2">
                <span className="text-sm text-muted-foreground">
                  {draft[col.key] === "true" ? "Ativo" : "Inativo"}
                </span>
                <Switch
                  id={`${config.table}-${col.key}`}
                  checked={draft[col.key] === "true"}
                  onCheckedChange={(checked) =>
                    setDraft((current) => ({ ...current, [col.key]: String(checked) }))
                  }
                />
              </div>
            ) : col.type === "select" ? (
              <Select
                value={draft[col.key] ?? ""}
                onValueChange={(v) => setDraft((d) => ({ ...d, [col.key]: v }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  {(col.options ?? []).map((opt) => (
                    <SelectItem key={opt} value={opt}>
                      {col.optionLabels?.[opt] ?? opt}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : col.type === "whatsapp" ? (
              <TextoWhatsApp
                value={draft[col.key] ?? ""}
                onChange={(v) => setDraft((d) => ({ ...d, [col.key]: v }))}
                pasta={`notas/${text(empresaId)}`}
              />
            ) : col.type === "tel" ? (
              <PhoneInput
                value={draft[col.key] ?? ""}
                onChange={(phone) => setDraft((current) => ({ ...current, [col.key]: phone }))}
              />
             ) : col.type === "icon" ? (
               <IconPicker
                 value={draft[col.key] ?? ""}
                 onChange={(icon) => setDraft((current) => ({ ...current, [col.key]: icon }))}
               />
             ) : col.type === "color" ? (
               <div className="flex items-center gap-2">
                 <input
                   type="color"
                   aria-label={col.label}
                   value={/^#[0-9a-fA-F]{6}$/.test(draft[col.key] ?? "") ? draft[col.key] : "#0ea5e9"}
                   onChange={(e) => setDraft((current) => ({ ...current, [col.key]: e.target.value }))}
                   className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-border bg-background p-1"
                 />
                 <Input
                   value={draft[col.key] ?? ""}
                   placeholder="#0ea5e9"
                   onChange={(e) => setDraft((d) => ({ ...d, [col.key]: e.target.value }))}
                 />
               </div>
             ) : (
              <Input
                value={draft[col.key] ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, [col.key]: e.target.value }))}
              />
            )}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-end gap-2 border-t pt-4">
        <Button variant="ghost" onClick={resetForm}>
          Cancelar
        </Button>
        <Button onClick={save}>
          {editing ? "Salvar alterações" : "Adicionar"}
        </Button>
      </div>
      </>
      );
      if (!config.sheet) return (
        <Dialog open={formAberto} onOpenChange={(o) => { if (!o) resetForm(); }}>
          <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
            <DialogHeader><DialogTitle>{editing ? `Editar — ${config.title}` : `Novo — ${config.title}`}</DialogTitle></DialogHeader>
            {formAberto && corpo}
          </DialogContent>
        </Dialog>
      );
      return (
        <Sheet open={formAberto} onOpenChange={(o) => { if (!o) resetForm(); }}>
          <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-none md:w-[60vw]">
            <SheetHeader>
              <SheetTitle>{editing ? `Editar ${config.title.toLowerCase().replace(/s$/, "")}` : `Nova ${config.title.toLowerCase().replace(/s$/, "")}`}</SheetTitle>
            </SheetHeader>
            {formAberto && corpo}
          </SheetContent>
        </Sheet>
      );
      })()}
      <WidgetChatDialog instancia={widgetInst} onClose={() => setWidgetInst(null)} />
      <PerfilWhatsAppDialog instancia={perfilInst} onClose={() => setPerfilInst(null)} />
      <QrComercialDialog instancia={qrComercial} onClose={() => setQrComercial(null)} />
      <WebhookDetalhesDialog instancia={webhookInst} onClose={() => setWebhookInst(null)} onSincronizado={refresh} />
      <QrCodeDialog
        instancia={qrInst}
        onOpenChange={(o) => !o && setQrInst(null)}
        onConnected={async (inst) => {
          const key = idColumn(inst);
          const { error } = await supabase
            .from(config.table)
            .update({ status_conexao: "conectado" } as never)
            .eq(key, inst[key] as never);
          if (error) {
            toast.error(`Não foi possível salvar a conexão: ${error.message}`);
            return;
          }
          toast.success("WhatsApp conectado!");
          setQrInst(null);
          refresh();
        }}
      />
    </div>
  );
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  empresa: Row | null;
  saving?: boolean;
  onSave: (values: Row) => void;
  /** Submenus (funções filhas) na ordem e com o título da tabela funcoes. */
  sections?: Array<{ key: string; kind: string; label: string; perms: ChildPerms }>;
  readOnly?: boolean;
  /** Telas da equipe (colaboradores, perfis, fluxos, pessoas) liberadas ao perfil: viram abas desta empresa. */
  abasEquipe?: Array<{ path: string; label: string }>;
};

const ABA_EQUIPE = "__eq:";

const DEFAULT_SECTIONS = [
  { key: "dados", kind: "dados", label: "Dados", perms: FULL },
  { key: "instancias", kind: "instancias", label: "Instâncias", perms: FULL },
  { key: "campos", kind: "campos", label: "Campos", perms: FULL },
  { key: "etiquetas", kind: "etiquetas", label: "Etiquetas", perms: FULL },
  { key: "notas", kind: "notas", label: "Notas rápidas", perms: FULL },
];

export function EmpresaSheet({ open, onOpenChange, empresa, saving, onSave, sections, readOnly, abasEquipe = [] }: Props) {
  // Instâncias pertencem à empresa editada: aba dentro do formulário.
  const comSecoes = !!sections && sections.length > 0;
  const todas = comSecoes ? sections! : DEFAULT_SECTIONS;
  const iaSecao = comSecoes ? todas.find((t) => t.kind === "ia") : { perms: readOnly ? { canCreate: false, canUpdate: false, canDelete: false } : FULL };
  const docSecao = comSecoes ? todas.find((t) => t.kind === "documentos") : { perms: FULL };
  const emailSecao = comSecoes ? todas.find((t) => t.kind === "email") : { perms: readOnly ? { canCreate: false, canUpdate: false, canDelete: false } : FULL };
  const baseTabs = todas.filter((t) => t.kind !== "ia" && t.kind !== "documentos" && t.kind !== "email");
  const tabs = [...baseTabs.filter((t) => t.kind === "dados"), ...baseTabs.filter((t) => t.kind !== "dados")];
  // Com seções vindas de /funcoes, cada aba obedece à própria permissão.
  if (comSecoes) readOnly = false;
  const [cnpjLoading, setCnpjLoading] = useState(false);
  const { empresaId: empresaAtivaId } = useAudit();
  const { isMaster: souMaster, usuario } = useAuth();
  const empresaAbertaId = empresa ? text(rowId(empresa)) : "";
  const escopoEq = escopoEquipe({
    empresaId: empresaAbertaId,
    operadora: !!empresa && empresa["is_tenant"] !== false,
    isMaster: souMaster,
    minhaEmpresaId: text(pick(usuario ?? {}, ["empresa_id", "id_empresa", "empresaid"])),
  });
  const equipe = escopoEq ? abasEquipe : [];
  const primeiraAba = tabs[0]!.key;
  const [aba, setAba] = useState(primeiraAba);
  // Cada abertura (ou troca de empresa) começa nos dados cadastrais.
  useEffect(() => { if (open) setAba(primeiraAba); }, [open, empresaAbertaId, primeiraAba]);
  const naEquipe = aba.startsWith(ABA_EQUIPE);

  async function lookupCnpj(value: string) {
    const cnpj = digitsOnly(value);
    if (cnpj.length !== 14) { toast.error("Informe os 14 dígitos do CNPJ."); return; }
    if (!isValidCpfCnpj(cnpj)) { toast.error("CNPJ inválido."); return; }
    setCnpjLoading(true);
    try {
      const res = await fetchCnpj(cnpj);
      if (!res.ok) { toast.error("CNPJ não encontrado na Receita Federal."); return; }
      const d = await res.json();
      const tel = (v: unknown) => { const n = digitsOnly(String(v ?? "")); return n.length >= 10 ? `+55${n}` : ""; };
      const cep = digitsOnly(String(d.cep ?? "")).replace(/^(\d{5})(\d{3})$/, "$1-$2");
      const rua = [d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(" ").trim();
      const s = (v: unknown) => (v == null ? "" : String(v));
      setValues((p) => ({
        ...p,
        nome: nomeProprio(d.razao_social || p["nome"] || ""),
        titulo: p["titulo"] || nomeProprio(d.nome_fantasia || d.razao_social || ""),
        cep: cep || p["cep"] || "",
        endereco: rua || p["endereco"] || "",
        numero: s(d.numero) || p["numero"] || "",
        complemento: s(d.complemento) || p["complemento"] || "",
        bairro: s(d.bairro) || p["bairro"] || "",
        cidade: s(d.municipio) || p["cidade"] || "",
        uf: s(d.uf) || p["uf"] || "",
        situacao_cadastral: s(d.descricao_situacao_cadastral),
        natureza_juridica: s(d.natureza_juridica),
        porte: s(d.porte || d.descricao_porte),
        capital_social: s(d.capital_social),
        opcao_pelo_simples: String(d.opcao_pelo_simples === true),
        opcao_pelo_mei: String(d.opcao_pelo_mei === true),
        cnae_principal_codigo: s(d.cnae_fiscal),
        cnae_principal_descricao: s(d.cnae_fiscal_descricao),
        telefone1: tel(d.ddd_telefone_1) || p["telefone1"] || "",
        telefone2: tel(d.ddd_telefone_2) || p["telefone2"] || "",
      }));
      setExtras({
        cnaes_secundarios: (Array.isArray(d.cnaes_secundarios) ? d.cnaes_secundarios : [])
          .filter((i: { codigo?: number }) => i.codigo)
          .map((i: { codigo: number; descricao: string }) => ({ codigo: String(i.codigo), descricao: i.descricao ?? "" })),
        qsa: (Array.isArray(d.qsa) ? d.qsa : []).map((i: Record<string, unknown>) => ({
          nome: s(i["nome_socio"]), qualificacao: s(i["qualificacao_socio"]), pais: s(i["pais"]), faixa_etaria: s(i["faixa_etaria"]),
        })),
        alterado: true,
      });
      const sit = String(d.descricao_situacao_cadastral ?? "");
      if (sit && sit.toUpperCase() !== "ATIVA") toast.warning(`Situação cadastral: ${sit}.`);
      else toast.success("Dados encontrados na Receita Federal.");
    } catch {
      toast.error("Não foi possível consultar o CNPJ.");
    } finally {
      setCnpjLoading(false);
    }
  }
  const [geoLoading, setGeoLoading] = useState(false);
  async function buscarCoordenadas(gps = false) {
    setGeoLoading(true);
    try {
      const end = [[values["endereco"], values["numero"]].filter(Boolean).join(", "), values["bairro"], [values["cidade"], values["uf"]].filter(Boolean).join("/")]
        .filter(Boolean).join(" - ");
      const cep = values["cep"] || ((values["endereco"] ?? "").match(/\d{5}-?\d{3}/) ?? [""])[0];
      const c = gps ? await gpsNavegador() : await geocodificar({ livre: end.replace(/CEP\s*/i, ""), cep });
      if (!c) { toast.error(gps ? "Não foi possível obter a localização do aparelho." : "Não encontramos coordenadas para este endereço."); return; }
      setValues((p) => ({ ...p, latitude: String(c.latitude), longitude: String(c.longitude) }));
      toast.success("Coordenadas preenchidas.");
    } finally { setGeoLoading(false); }
  }
  const { data: quadros = [] } = useTableRows("kanban_nome");
  const etiquetasCfg = useMemo<ChildConfig>(() => {
    const eid = text(pick(empresa, ["id", "empresa_id"]));
    const lista = quadros
      .filter((k) => !eid || !pick(k, ["empresa_id"]) || text(pick(k, ["empresa_id"])) === eid)
      .map((k) => ({ id: text(rowId(k)), nome: text(pick(k, ["nome", "descricao"])) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    const labels: Record<string, string> = { "": "Todos os quadros", [TODOS_QUADROS]: "Todos os quadros" };
    for (const q of lista) labels[q.id] = q.nome;
    return {
      ...ETIQUETAS,
      columns: [
        ...ETIQUETAS.columns.slice(0, 2),
        { key: "kanban_id", label: "Quadro (Kanban)", type: "select", nullable: true, options: [TODOS_QUADROS, ...lista.map((q) => q.id)], optionLabels: labels },
        ...ETIQUETAS.columns.slice(2),
      ],
    };
  }, [quadros, empresa]);
  const configFor: Record<string, ChildConfig> = { instancias: INSTANCIAS, campos: CAMPOS, etiquetas: etiquetasCfg, notas: NOTAS };
  const [values, setValues] = useState<Record<string, string>>({});
  const { data: classificacoes = [] } = useClassificacoes();
  type Cnae = { codigo: string; descricao: string };
  type Socio = { nome: string; qualificacao: string; pais: string; faixa_etaria: string };
  const [extras, setExtras] = useState<{ cnaes_secundarios: Cnae[]; qsa: Socio[]; alterado: boolean }>({ cnaes_secundarios: [], qsa: [], alterado: false });
  const dadosPerms = tabs.find((t) => t.kind === "dados")?.perms;
  const dadosLocked =
    !!readOnly || (dadosPerms ? !(empresa ? dadosPerms.canUpdate : dadosPerms.canCreate) : false);

  useEffect(() => {
    if (!open) return;
    const next: Record<string, string> = {};
    for (const field of EMPRESA_FIELDS) next[field.key] = text(pick(empresa, [field.key], ""));
    if (!next["tipo_pessoa"]) next["tipo_pessoa"] = "Jurídica";
    if (!next["is_tenant"]) next["is_tenant"] = empresa ? "false" : "true";
    setValues(next);
    const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    setExtras({ cnaes_secundarios: arr<Cnae>(empresa?.["cnaes_secundarios"]), qsa: arr<Socio>(empresa?.["qsa"]), alterado: false });
  }, [open, empresa]);

  const title = useMemo(() => (empresa ? "Editar empresa" : "Nova empresa"), [empresa]);

  const submit = () => {
    const document = values["cnpj_cpf"] ?? "";
    const dig = digitsOnly(document);
    if (dig && values["tipo_pessoa"] === "Física" && dig.length !== 11) { toast.error("Pessoa física: informe um CPF."); return; }
    if (dig && values["tipo_pessoa"] !== "Física" && dig.length !== 14) { toast.error("Pessoa jurídica: informe um CNPJ."); return; }
    if (document && !isValidCpfCnpj(document)) {
      toast.error("CNPJ / CPF: informe um documento válido.");
      return;
    }
    const comContatos = !!empresa && rowId(empresa) !== undefined;
    // Empresa existente: telefones vêm da lista de contatos; campos legados ocultos não bloqueiam o salvamento.
    if (!comContatos) {
      for (const key of ["telefone1", "telefone2"]) {
        const v = (values[key] ?? "").trim();
        const norm = v && !v.startsWith("+") && digitsOnly(v).length >= 10 ? `+55${digitsOnly(v)}` : v;
        if (norm !== v) values[key] = norm;
        if (!isCompletePhone(norm)) {
          toast.error(`${key === "telefone1" ? "Telefone 1" : "Telefone 2"}: informe um telefone válido.`);
          return;
        }
      }
    }
    const payload: Row = {};
    for (const field of EMPRESA_FIELDS) {
      if (comContatos && (field.key === "telefone1" || field.key === "telefone2")) continue;
      // Gestão condominial só é gravada para condomínios (colunas novas no banco).
      if (field.grupo === "gestao" && !ehCondominio(classificacoes, values["classificacao_id"])) continue;
      const raw = values[field.key] ?? "";
      if (raw === "" && !empresa) continue;
      if (field.type === "boolean") {
        if (raw === "") continue;
        payload[field.key] = raw === "true";
      } else if (field.numeric) {
        payload[field.key] = raw === "" ? null : Number(digitsOnly(raw)) || 0;
      } else if (field.coord) {
        payload[field.key] = coordNum(raw);
      } else if (field.type === "money") {
        const n = Number(raw.replace(/\./g, "").replace(",", "."));
        payload[field.key] = raw.trim() === "" || !Number.isFinite(n) ? null : n;
      } else if (field.fiscal || field.wl || field.nul) {
        payload[field.key] = raw.trim() || null;
      } else {
        payload[field.key] = raw;
      }
    }
    if (typeof payload["nome"] === "string") payload["nome"] = nomeProprio(payload["nome"]);
    // Título exibido: respeita exatamente o que foi digitado (ex.: "ConectCon HUB").
    if (typeof payload["titulo"] === "string") payload["titulo"] = payload["titulo"].trim();
    if (extras.alterado) { payload["cnaes_secundarios"] = extras.cnaes_secundarios; payload["qsa"] = extras.qsa; }
    onSave(payload);
  };

  const secao = (t: string) => <h3 className="text-muted-foreground mb-3 text-sm font-semibold uppercase tracking-wide">{t}</h3>;
  const camposDo = (g: NonNullable<EmpresaField["grupo"]>) => EMPRESA_FIELDS
    .filter((field) => (field.grupo ?? "fiscal") === g)
    .filter((field) => field.key !== "compartilhar_catalogo_filiais" || !empresa?.["empresa_pai_id"])
    .filter((field) => field.key !== "is_tenant" || souMaster)
    // Só aparece depois que o script de Agentes criou o campo, para o salvamento nunca falhar por causa dele.
    .filter((field) => field.key !== "usa_agentes" || (!!empresa && "usa_agentes" in empresa))
    .filter((field) => !(empresa && rowId(empresa) !== undefined && (field.key === "telefone1" || field.key === "telefone2")));
  const campo = (field: EmpresaField) => field.type === "classificacao" ? (
    <div key={field.key} className="min-w-0 sm:col-span-2">
      <ClassificacaoField value={values[field.key] ?? ""} disabled={dadosLocked} onChange={(v) => setValues((c) => ({ ...c, [field.key]: v }))} />
    </div>
  ) : (
              <div key={field.key}
                className={field.full || field.type === "tel" ? "min-w-0 sm:col-span-2" : "min-w-0"}
              >
                <Label htmlFor={field.key} className="mb-1.5 block">
                  {field.label}
                </Label>
                {field.type === "select" ? (
                  <Select
                    value={values[field.key] ?? ""}
                    onValueChange={(val) => setValues((c) => ({ ...c, [field.key]: val }))}
                  >
                    <SelectTrigger id={field.key}>
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      {field.options?.map((o) => (
                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : field.type === "color" ? (
                  <div className="flex gap-2">
                    <input
                      type="color"
                      aria-label={field.label}
                      className="h-10 w-12 shrink-0 cursor-pointer rounded-md border bg-background p-1"
                      value={/^#[0-9a-f]{6}$/i.test(values[field.key] ?? "") ? values[field.key] : "#2563eb"}
                      onChange={(e) => setValues((c) => ({ ...c, [field.key]: e.target.value }))}
                    />
                    <Input
                      id={field.key}
                      placeholder="Padrão do sistema"
                      value={values[field.key] ?? ""}
                      onChange={(e) => setValues((c) => ({ ...c, [field.key]: e.target.value }))}
                    />
                    {values[field.key] && (
                      <Button type="button" variant="ghost" size="icon" title="Restaurar padrão"
                        onClick={() => setValues((c) => ({ ...c, [field.key]: "" }))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ) : field.type === "favicon" ? (
                  <div className="space-y-1">
                    <PhotoUpload
                      value={values[field.key] ?? ""}
                      alt="Favicon da empresa"
                      onChange={(url) => setValues((c) => ({ ...c, [field.key]: url }))}
                    />
                    <p className="text-muted-foreground text-xs">Use uma imagem quadrada simples (ex.: 512×512). Sem favicon, o logo é usado.</p>
                  </div>
                ) : field.type === "boolean" ? (
                  <div className="flex h-10 items-center justify-between gap-3 rounded-md border bg-background px-3 py-2">
                    <span className="text-sm text-muted-foreground">
                      {field.key.startsWith("opcao_") ? (values[field.key] === "true" ? "Sim" : "Não") : values[field.key] === "true" ? "Ativo" : "Inativo"}
                    </span>
                    <Switch
                      id={field.key}
                      checked={values[field.key] === "true"}
                      onCheckedChange={(checked) =>
                        setValues((current) => ({ ...current, [field.key]: String(checked) }))
                      }
                    />
                  </div>
                ) : field.type === "tel" ? (
                  <PhoneInput
                    id={field.key}
                    value={values[field.key] ?? ""}
                    onChange={(phone) => setValues((current) => ({ ...current, [field.key]: phone }))}
                  />
                ) : field.type === "document" ? (
                  <div className="flex gap-2">
                    <DocumentInput
                      id={field.key}
                      value={values[field.key] ?? ""}
                      onChange={(document) => {
                        const prev = digitsOnly(values[field.key] ?? "");
                        setValues((current) => ({ ...current, [field.key]: document }));
                        const d = digitsOnly(document);
                        if (d.length === 14 && prev !== d && !dadosLocked) void lookupCnpj(d);
                      }}
                    />
                    <Button type="button" variant="outline" size="icon" disabled={dadosLocked || cnpjLoading}
                      title="Buscar dados na Receita Federal" onClick={() => void lookupCnpj(values[field.key] ?? "")}>
                      {cnpjLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                    </Button>
                  </div>
                ) : (
                  <Input
                    id={field.key}
                    value={values[field.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                  />
                )}
              </div>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto pb-0 sm:max-w-none md:w-[60vw]" {...(aba === `${ABA_EQUIPE}/fluxos` ? { "data-panel-full": "" } : {})}>
        <SheetHeader className="px-4 pb-4">
          <SheetTitle className="pr-8">{title}</SheetTitle>
        </SheetHeader>

        <Tabs key={primeiraAba} value={aba} onValueChange={setAba} className="min-w-0 px-4">
          <div className="flex flex-wrap items-center gap-2">
            <TabsList className="h-auto flex-wrap">
              {tabs.map((t) => (
                <TabsTrigger key={t.key} value={t.key}>{t.label}</TabsTrigger>
              ))}
              {empresa && iaSecao && <TabsTrigger value="__ia">Inteligência Artificial</TabsTrigger>}
              {empresa && emailSecao && rowId(empresa) !== undefined && <TabsTrigger value="__email">E-mail</TabsTrigger>}
              {equipe.map((a) => (
                <TabsTrigger key={a.path} value={`${ABA_EQUIPE}${a.path}`}>{a.label}</TabsTrigger>
              ))}
            </TabsList>
            {empresa && docSecao && rowId(empresa) !== undefined && (
              <div className="ml-auto">
                <DocumentosButton entidadeTipo="empresa" entidadeId={String(rowId(empresa))} entidadeNome={String(empresa["razao_social"] ?? empresa["nome"] ?? "")} registro={empresa} />
              </div>
            )}
          </div>

          {tabs.map((t) =>
            t.kind === "dados" ? (
          <TabsContent key={t.key} value={t.key} className="mt-4">
            <fieldset disabled={dadosLocked} className="min-w-0 disabled:opacity-70">
            <Tabs defaultValue="gerais">
              <TabsList className="h-auto flex-wrap">
                <TabsTrigger value="gerais">Dados Gerais</TabsTrigger>
                <TabsTrigger value="fiscal">Fiscal e Atividades</TabsTrigger>
                <TabsTrigger value="qsa">Quadro Societário</TabsTrigger>
                <TabsTrigger value="wl">White Label</TabsTrigger>
              </TabsList>

              <TabsContent value="gerais" className="mt-4 space-y-6">
                {values["situacao_cadastral"] && (
                  <div className={`flex flex-wrap items-center gap-2 rounded-lg border px-4 py-3 text-sm ${values["situacao_cadastral"].toUpperCase() === "ATIVA" ? "border-success/40 bg-success/10" : "border-destructive/40 bg-destructive/10"}`}>
                    <span className="font-medium">Situação na Receita Federal:</span>
                    <Badge variant={values["situacao_cadastral"].toUpperCase() === "ATIVA" ? "default" : "destructive"}>{values["situacao_cadastral"].toUpperCase()}</Badge>
                  </div>
                )}
                <div>
                  {secao("Identificação")}
                  <div className="grid gap-4 sm:grid-cols-2">{camposDo("gerais").map(campo)}</div>
                </div>
                {empresa && rowId(empresa) !== undefined && (
                  <div>
                    {secao("Contatos")}
                    <div className="rounded-lg border bg-muted/30 p-3">
                      <p className="mb-2 text-xs text-muted-foreground">Usados nos envios. O Principal ⭐ é espelhado no cadastro.</p>
                      <ContatosPainel entidade="empresa" entidadeId={String(rowId(empresa))} />
                    </div>
                  </div>
                )}
                {ehCondominio(classificacoes, values["classificacao_id"]) && (
                  <div>
                    {secao("Gestão condominial")}
                    <GestaoCondominial
                      values={values}
                      selfId={empresa && rowId(empresa) !== undefined ? String(rowId(empresa)) : undefined}
                      disabled={dadosLocked}
                      onChange={(k, v) => setValues((c) => ({ ...c, [k]: v }))}
                    />
                  </div>
                )}
                <div>
                  {secao("Endereço")}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {camposDo("endereco").filter((f) => !f.coord).map(campo)}
                    <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                      <span className="text-sm font-medium">Localização</span>
                      <Button type="button" variant="outline" size="sm" disabled={geoLoading} onClick={() => void buscarCoordenadas()}>
                        {geoLoading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <MapPin className="mr-1 h-4 w-4" />}Obter pelo endereço/CEP
                      </Button>
                      <Button type="button" variant="outline" size="sm" disabled={geoLoading} onClick={() => void buscarCoordenadas(true)}>
                        <LocateFixed className="mr-1 h-4 w-4" />Localização do aparelho
                      </Button>
                    </div>
                    {camposDo("endereco").filter((f) => f.coord).map(campo)}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="fiscal" className="mt-4 space-y-6">
                <div>
                  {secao("Porte e enquadramento")}
                  <div className="grid gap-4 sm:grid-cols-2">{camposDo("fiscal").filter((f) => !f.fiscal && !f.key.startsWith("cnae")).map(campo)}</div>
                </div>
                <div>
                  {secao("Atividades econômicas")}
                  <div className="grid gap-4 sm:grid-cols-2">{camposDo("fiscal").filter((f) => f.key.startsWith("cnae")).map(campo)}</div>
                  <div className="mt-4 rounded-lg border p-4">
                    <div className="text-muted-foreground mb-2 text-xs font-medium">CNAEs Secundários ({extras.cnaes_secundarios.length})</div>
                    {extras.cnaes_secundarios.length === 0
                      ? <span className="text-muted-foreground text-sm">Nenhum CNAE secundário. Use a busca do CNPJ para preencher.</span>
                      : <ul className="divide-y text-sm">
                          {extras.cnaes_secundarios.map((c) => (
                            <li key={c.codigo} className="py-1.5"><span className="font-mono font-semibold">{c.codigo}</span> — {c.descricao}</li>
                          ))}
                        </ul>}
                  </div>
                </div>
                <div>
                  {secao("Emissão de notas (NF-e / NFS-e)")}
                  <div className="grid gap-4 sm:grid-cols-2">{camposDo("fiscal").filter((f) => f.fiscal).map(campo)}</div>
                  {empresa && rowId(empresa) !== undefined && <FocusNfeSync empresaId={String(rowId(empresa))} />}
                </div>
              </TabsContent>

              <TabsContent value="qsa" className="mt-4">
                {extras.qsa.length === 0
                  ? <div className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">Nenhum sócio registrado. Use a busca do CNPJ em Dados Gerais para preencher.</div>
                  : <div className="grid gap-3">
                      {extras.qsa.map((s, i) => (
                        <div key={`${s.nome}-${i}`} className="rounded-lg border p-4">
                          <div className="font-medium">{s.nome || "—"}</div>
                          <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                            {s.qualificacao && <span>{s.qualificacao}</span>}
                            {s.pais && <span>País: {s.pais}</span>}
                            {s.faixa_etaria && <span>Faixa etária: {s.faixa_etaria}</span>}
                          </div>
                        </div>
                      ))}
                    </div>}
              </TabsContent>

              <TabsContent value="wl" className="mt-4 space-y-6">
                <p className="text-muted-foreground text-xs">Logos, cores, ícone e endereço aplicados ao sistema para os usuários desta empresa. Deixe vazio para usar o padrão.</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="light rounded-lg border border-border bg-background p-3 text-foreground">
                    <p className="mb-2 text-sm font-medium">Logo — modo claro (padrão)</p>
                    <PhotoUpload
                      value={values["logo"] ?? ""}
                      alt={values["nome"] ? `Logo de ${values["nome"]}` : "Logo da empresa"}
                      onChange={(url) => setValues((current) => ({ ...current, logo: url }))}
                    />
                  </div>
                  <div className="dark rounded-lg border border-border bg-background p-3 text-foreground">
                    <p className="mb-2 text-sm font-medium">Logo — modo escuro (opcional)</p>
                    <PhotoUpload
                      value={values["logo_escuro"] ?? ""}
                      alt="Logo para o modo escuro"
                      onChange={(url) => setValues((current) => ({ ...current, logo_escuro: url }))}
                    />
                    <p className="mt-2 text-xs text-muted-foreground">Sem logo escuro, o logo padrão é usado.</p>
                  </div>
                  <div className="rounded-lg border border-border bg-background p-3 text-foreground sm:col-span-2">
                    <p className="mb-2 text-sm font-medium">Imagem da tela de login (opcional)</p>
                    <PhotoUpload
                      value={values["login_imagem"] ?? ""}
                      alt="Imagem da tela de login"
                      onChange={(url) => setValues((current) => ({ ...current, login_imagem: url }))}
                    />
                    <p className="mt-2 text-xs text-muted-foreground">Aparece ao lado do formulário de login no endereço exclusivo da empresa. Use uma imagem vertical (ex.: 1024×1536).</p>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">{camposDo("wl").filter((f) => f.type !== "photo").map(campo)}</div>
              </TabsContent>
            </Tabs>
            </fieldset>
          </TabsContent>
            ) : (
              <TabsContent key={t.key} value={t.key} className="mt-4">
                {configFor[t.kind] ? (
                  <ChildTable config={configFor[t.kind]!} empresa={empresa} perms={readOnly ? { canCreate: false, canUpdate: false, canDelete: false } : t.perms} />
                ) : (
                  <p className="text-sm text-muted-foreground">Em breve.</p>
                )}
              </TabsContent>
            ),
          )}
          <TabsContent value="__email" className="mt-4">
            {empresa && rowId(empresa) !== undefined && (
              <EmpresaEmailPainel empresaId={text(rowId(empresa))} readOnly={!emailSecao?.perms.canUpdate} />
            )}
          </TabsContent>
          {empresa && equipe.map((a) => (
            <TabsContent key={a.path} value={`${ABA_EQUIPE}${a.path}`} className="mt-4 min-w-0 space-y-3">
              <p className="bg-muted text-muted-foreground rounded-md px-3 py-2 text-sm">
                Você está trabalhando em <strong className="text-foreground">{text(pick(empresa, ["nome", "titulo", "nome_fantasia", "razao_social"], "esta empresa"))}</strong>. O que for cadastrado ou alterado aqui fica nesta empresa.
              </p>
              {aba === `${ABA_EQUIPE}${a.path}` && (
                escopoEq === "contexto"
                  ? <AuthEscopoEmpresa empresa={empresa}><ConteudoAbaFilha path={a.path} /></AuthEscopoEmpresa>
                  : <ConteudoAbaFilha path={a.path} />
              )}
            </TabsContent>
          ))}
          <TabsContent value="__ia" className="mt-4">
            {empresa && text(rowId(empresa)) === text(empresaAtivaId) ? (
              <IaConfigPainel readOnly={!iaSecao?.perms.canUpdate} />
            ) : (
              <p className="text-sm text-muted-foreground">
                A configuração de IA vale para a empresa em que você está conectado. Entre nesta empresa para configurá-la.
              </p>
            )}
          </TabsContent>
        </Tabs>

        <div data-rodape-ficha className="bg-background sticky bottom-0 z-10 mt-4 flex justify-end gap-2 border-t px-6 py-4">
          {naEquipe ? (
            // Cada tela da equipe grava por conta própria: aqui só resta fechar a ficha.
            <Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button onClick={submit} disabled={saving || dadosLocked}>
                {saving ? "Salvando…" : "Salvar"}
              </Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
