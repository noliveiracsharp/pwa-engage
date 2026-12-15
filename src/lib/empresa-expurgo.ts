/**
 * Expurgo de empresa (somente Master): leitura do diagnóstico devolvido por
 * fn_empresa_expurgo_diagnostico e regras da confirmação. O que é apagado é decidido no banco.
 */
export type OpcaoExpurgo = "inativar" | "reativar" | "operacional" | "total";

export type DiagnosticoExpurgo = {
  empresa: { id: string; nome: string; documento: string | null; is_tenant: boolean; status: boolean };
  bloqueios: string[];
  cadastros: { total: number; nomes: string[] };
  usuarios: number;
  logins: number;
  operacional: { tabela: string; qtd: number }[];
  vinculos: {
    tabela: string; coluna: string; empresa_id: string | null; empresa: string | null;
    qtd: number; valor: number | null; acao: "apagar" | "desvincular";
  }[];
};

const ROTULOS: Record<string, string> = {
  usuarios: "Usuários",
  perfil: "Perfis de acesso",
  menu: "Permissões dos perfis",
  empresas: "Cadastros que a citam",
  financeiro_titulos: "Contas a pagar e a receber",
  financeiro_titulos_itens: "Rateios de títulos",
  financeiro_baixas: "Baixas financeiras",
  notas_fiscais: "Notas fiscais",
  orcamentos: "Ofertas",
  orcamentos_itens: "Itens de Ofertas",
  atendimentos: "Atendimentos",
  atendimentos_mensagem: "Mensagens de atendimento",
  pessoas: "Pessoas / contatos",
  cadastro_contatos: "Contatos do cadastro",
  crm_interacoes: "Interações do CRM",
  despesas_lancamentos: "Reembolsos",
  itens: "Produtos e serviços",
  plano_contas: "Plano de contas",
  projetos: "Projetos",
  projetos_tarefas: "Tarefas",
  usuario_kanban: "Quadros kanban",
  auditoria_logs: "Registros de auditoria",
  cond_unidades: "Unidades do condomínio",
  cond_unidades_vinculos: "Moradores vinculados",
  cond_atendimentos: "Chamados do condomínio",
  manutencao_os: "Ordens de serviço",
  clientes_contratos: "Contratos",
};

/** Nome amigável de uma tabela; as desconhecidas viram texto legível em vez de sumir. */
export function rotuloTabela(tabela: string): string {
  const fixo = ROTULOS[tabela];
  if (fixo) return fixo;
  const limpo = tabela.replace(/^cond_/, "condomínio: ").replace(/_/g, " ").trim();
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

const FINANCEIRO = /^(financeiro|notas_fiscais|fiscal|cobranca)/;

export type VinculoResumo = { empresa: string; linhas: { rotulo: string; qtd: number; valor: number | null; acao: "apagar" | "desvincular" }[] };

/** Vínculos com outras empresas, agrupados por empresa (cadastros sem dono vão para "Outros cadastros"). */
export function vinculosPorEmpresa(d: DiagnosticoExpurgo): VinculoResumo[] {
  const grupos = new Map<string, Map<string, VinculoResumo["linhas"][number]>>();
  for (const v of d.vinculos) {
    const empresa = v.empresa ?? "Outros cadastros";
    const rotulo = rotuloTabela(v.tabela);
    const linhas = grupos.get(empresa) ?? new Map();
    const atual = linhas.get(rotulo);
    const valor = v.valor === null || v.valor === undefined ? null : Number(v.valor);
    linhas.set(rotulo, {
      rotulo,
      qtd: (atual?.qtd ?? 0) + Number(v.qtd),
      valor: valor === null ? (atual?.valor ?? null) : (atual?.valor ?? 0) + valor,
      acao: atual?.acao === "apagar" ? "apagar" : v.acao,
    });
    grupos.set(empresa, linhas);
  }
  return [...grupos.entries()]
    .map(([empresa, linhas]) => ({ empresa, linhas: [...linhas.values()].sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR")) }))
    .sort((a, b) => a.empresa.localeCompare(b.empresa, "pt-BR"));
}

/** Há faturamento (títulos, notas, cobranças) de outra empresa contra esta? */
export function temFaturamentoExterno(d: DiagnosticoExpurgo): boolean {
  return d.vinculos.some((v) => FINANCEIRO.test(v.tabela) && Number(v.qtd) > 0);
}

/** Dados próprios da empresa, do mais volumoso para o menos. */
export function operacionalOrdenado(d: DiagnosticoExpurgo): { rotulo: string; qtd: number }[] {
  return d.operacional
    .map((o) => ({ rotulo: rotuloTabela(o.tabela), qtd: Number(o.qtd) }))
    .sort((a, b) => b.qtd - a.qtd || a.rotulo.localeCompare(b.rotulo, "pt-BR"));
}

const normal = (s: string) => s.trim().toLocaleLowerCase("pt-BR");

/** Inativar e reativar não pedem digitação; os expurgos exigem o nome exato da empresa. */
export function confirmacaoValida(opcao: OpcaoExpurgo, nome: string, digitado: string): boolean {
  if (opcao === "inativar" || opcao === "reativar") return true;
  return normal(nome) !== "" && normal(nome) === normal(digitado);
}

export type ErroExpurgo = { mensagem: string; podeForcar: boolean; comandoSql?: string };

/** Traduz o erro do banco para quem está na tela. */
export function erroExpurgo(e: { code?: string; message?: string } | null | undefined, ctx?: { id: string; modo: string; nome: string }): ErroExpurgo {
  const code = e?.code ?? "";
  const msg = e?.message ?? "";
  if (code === "EX001") return { mensagem: msg, podeForcar: true };
  if (code === "PGRST202" || code === "42883" || /could not find the function|does not exist/i.test(msg))
    return { mensagem: "A rotina de expurgo ainda não foi instalada no banco. Rode o script conectcon-empresa-expurgo.sql no SQL Editor.", podeForcar: false };
  if (code === "57014" || /statement timeout/i.test(msg))
    return {
      mensagem: "A empresa tem dados demais para expurgar pela tela dentro do tempo limite. Nada foi apagado. Rode o comando abaixo no SQL Editor.",
      podeForcar: false,
      ...(ctx ? { comandoSql: `select public.fn_empresa_expurgar('${ctx.id}', '${ctx.modo}', '${ctx.nome.replace(/'/g, "''")}');` } : {}),
    };
  if (code === "55P03" || /lock timeout/i.test(msg))
    return { mensagem: "O sistema está gravando dados nessas tabelas agora. Nada foi apagado; tente novamente em instantes.", podeForcar: false };
  if (code === "23503")
    return { mensagem: `Há registros ligados a esta empresa que o expurgo não conseguiu remover. Nada foi apagado. Detalhe: ${msg}`, podeForcar: false };
  return { mensagem: msg || "Não foi possível concluir. Nada foi apagado.", podeForcar: false };
}
