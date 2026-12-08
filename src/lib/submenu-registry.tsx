import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/**
 * Liga o caminho (path) de uma função filha de /funcoes à tela que a aba exibe.
 * A aba só aparece se o caminho estiver aqui E a view vw_menu_usuario_perfil liberar a função.
 */
type Loader = () => Promise<{ Route: { options: { component?: unknown } } }>;
const fromRoute = (load: Loader): LazyExoticComponent<ComponentType> =>
  lazy(async () => {
    const m = await load();
    return { default: m.Route.options.component as ComponentType };
  });

export const SUBMENU_REGISTRY: Record<string, LazyExoticComponent<ComponentType>> = {
  "/marcas": fromRoute(() => import("@/routes/_authenticated/marcas")),
  "/unid_medida": fromRoute(() => import("@/routes/_authenticated/unid_medida")),
  "/centro_custos": fromRoute(() => import("@/routes/_authenticated/centro_custos")),
  "/instancias": fromRoute(() => import("@/routes/_authenticated/instancias")),
  "/estoque": fromRoute(() => import("@/routes/_authenticated/estoque")),
  "/comissoes": fromRoute(() => import("@/routes/_authenticated/comissoes")),
  "/projetos/templates": fromRoute(() => import("@/routes/_authenticated/projetos_.templates")),
  "/perfil": fromRoute(() => import("@/routes/_authenticated/perfil")),
  "/funcoes": fromRoute(() => import("@/routes/_authenticated/funcoes")),
  "/usuarios": fromRoute(() => import("@/routes/_authenticated/usuarios")),
  "/empresas": fromRoute(() => import("@/routes/_authenticated/empresas")),
  "/pessoas": fromRoute(() => import("@/routes/_authenticated/pessoas")),
  "/parceiros": fromRoute(() => import("@/routes/_authenticated/parceiros")),
  "/itens": fromRoute(() => import("@/routes/_authenticated/itens")),
  "/orcamentos": fromRoute(() => import("@/routes/_authenticated/orcamentos")),
  "/fluxos": fromRoute(() => import("@/routes/_authenticated/fluxos")),
  "/kanban": fromRoute(() => import("@/routes/_authenticated/kanban")),
  "/laudos": fromRoute(() => import("@/routes/_authenticated/laudos")),
  "/cotacoes": fromRoute(() => import("@/routes/_authenticated/cotacoes")),
  "/veiculos": fromRoute(() => import("@/routes/_authenticated/veiculos")),
  "/financeiro": fromRoute(() => import("@/routes/_authenticated/financeiro")),
  "/manutencoes": fromRoute(() => import("@/routes/_authenticated/manutencoes")),
  "/relatorios": fromRoute(() => import("@/routes/_authenticated/relatorios")),
  "/admin/planos": fromRoute(() => import("@/routes/_authenticated/admin.planos")),
  "/admin/modulos": fromRoute(() => import("@/routes/_authenticated/admin.modulos")),
  "/admin/clientes": fromRoute(() => import("@/routes/_authenticated/admin.clientes")),
  "/admin/versoes": fromRoute(() => import("@/routes/_authenticated/admin.versoes")),
  "/reembolsos": fromRoute(() => import("@/routes/_authenticated/reembolsos")),
  "/sdr": fromRoute(() => import("@/routes/_authenticated/sdr")),
  "/documentos": fromRoute(() => import("@/routes/_authenticated/documentos")),
  "/auditoria": fromRoute(() => import("@/routes/_authenticated/auditoria")),
  "/itens_categorias": fromRoute(() => import("@/routes/_authenticated/itens_categorias")),
  "/plano_contas": fromRoute(() => import("@/routes/_authenticated/plano_contas")),
  "/notas_fiscais": fromRoute(() => import("@/routes/_authenticated/notas_fiscais")),
  "/projetos": fromRoute(() => import("@/routes/_authenticated/projetos")),
  "/atendimentos": fromRoute(() => import("@/routes/_authenticated/atendimentos")),
  "/planner": fromRoute(() => import("@/routes/_authenticated/planner")),
  "/relatorios/atendimentos": fromRoute(() => import("@/routes/_authenticated/relatorios_.atendimentos")),
  "/relatorios/board": fromRoute(() => import("@/routes/_authenticated/relatorios_.board")),
  "/relatorios/comercial": fromRoute(() => import("@/routes/_authenticated/relatorios_.comercial")),
  "/relatorios/dre-gerencial": fromRoute(() => import("@/routes/_authenticated/relatorios_.dre-gerencial")),
  "/relatorios/dre-ofertas": fromRoute(() => import("@/routes/_authenticated/relatorios_.dre-ofertas")),
  "/relatorios/envios": fromRoute(() => import("@/routes/_authenticated/relatorios_.envios")),
  "/relatorios/kpis": fromRoute(() => import("@/routes/_authenticated/relatorios_.kpis")),
  "/relatorios/cobertura": fromRoute(() => import("@/routes/_authenticated/relatorios_.cobertura")),
  "/orcamentos/captacao": lazy(() => import("@/components/layout/AbasConfiguracao").then((m) => ({ default: m.AbaCaptacaoLeads }))),
  "/orcamentos/regua": lazy(() => import("@/components/layout/AbasConfiguracao").then((m) => ({ default: m.AbaReguaOfertas }))),
  "/orcamentos/workflow": lazy(() => import("@/components/layout/AbasConfiguracao").then((m) => ({ default: m.AbaWorkflowOfertas }))),
  "/cotacoes/workflow": lazy(() => import("@/components/layout/AbasConfiguracao").then((m) => ({ default: m.AbaWorkflowCompras }))),
  "/cotacoes/textos-whatsapp": lazy(() => import("@/components/layout/AbasConfiguracao").then((m) => ({ default: m.AbaTextosWhatsapp }))),
};
