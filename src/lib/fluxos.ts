/** Tipos e catálogo de blocos do Construtor Visual de Fluxos. */
export type TipoNo =
  | "gatilho"
  | "mensagem"
  | "menu"
  | "pergunta"
  | "condicao"
  | "switch"
  | "horario"
  | "atraso"
  | "kanban"
  | "atribuir"
  | "campo"
  | "ia"
  | "transbordo"
  | "encerrar"
  | "subfluxo"
  | "http"
  | "codigo"
  | "cnpj";

/** Campos que o bloco "Consultar CNPJ" cria (sufixos após o prefixo). */
export const CAMPOS_CNPJ = ["cnpj", "razao_social", "nome_fantasia", "situacao", "cidade", "uf", "endereco", "bairro", "cep", "telefone", "email", "atividade"] as const;

export type DadosNo = Record<string, unknown> & { titulo?: string };

export type CategoriaNo = "Gatilhos" | "Mensagens" | "Lógica" | "Kanban / CRM" | "Integrações" | "IA" | "Fim";

export const CATALOGO: { tipo: TipoNo; nome: string; categoria: CategoriaNo; descricao: string }[] = [
  { tipo: "gatilho", nome: "Início", categoria: "Gatilhos", descricao: "Mensagem recebida, palavra-chave ou novo contato" },
  { tipo: "mensagem", nome: "Enviar mensagem", categoria: "Mensagens", descricao: "Texto enviado ao cliente" },
  { tipo: "menu", nome: "Menu de opções", categoria: "Mensagens", descricao: "1 - Comercial, 2 - Suporte…" },
  { tipo: "pergunta", nome: "Pergunta", categoria: "Mensagens", descricao: "Aguarda resposta e guarda em variável" },
  { tipo: "condicao", nome: "Condição", categoria: "Lógica", descricao: "Se / Senão" },
  { tipo: "switch", nome: "Switch (vários caminhos)", categoria: "Lógica", descricao: "Um caminho para cada valor + Padrão" },
  { tipo: "horario", nome: "Horário de atendimento", categoria: "Lógica", descricao: "Aberto / Fechado" },
  { tipo: "subfluxo", nome: "Executar outro fluxo", categoria: "Lógica", descricao: "Continua a conversa em outro fluxo" },
  { tipo: "codigo", nome: "Executar JavaScript", categoria: "Lógica", descricao: "Transforma dados e listas com código" },
  { tipo: "atraso", nome: "Aguardar", categoria: "Lógica", descricao: "Pausa em segundos" },
  { tipo: "kanban", nome: "Mover no Kanban", categoria: "Kanban / CRM", descricao: "Quadro e etapa destino" },
  { tipo: "atribuir", nome: "Atribuir atendente", categoria: "Kanban / CRM", descricao: "Departamento, roleta ou pessoa" },
  { tipo: "campo", nome: "Preencher campo", categoria: "Kanban / CRM", descricao: "Campo personalizado do contato" },
  { tipo: "http", nome: "Requisição HTTP / API", categoria: "Integrações", descricao: "Chama uma API e guarda a resposta" },
  { tipo: "cnpj", nome: "Consultar CNPJ", categoria: "Integrações", descricao: "Busca razão social, cidade e situação" },
  { tipo: "ia", nome: "Perguntar à IA", categoria: "IA", descricao: "Responde com a base de conhecimento" },
  { tipo: "transbordo", nome: "Transferir p/ humano", categoria: "Fim", descricao: "Encerra o bot e avisa a equipe" },
  { tipo: "encerrar", nome: "Encerrar atendimento", categoria: "Fim", descricao: "Finaliza a conversa" },
];

/** Modelos de IA oferecidos no bloco "Perguntar à IA" (IDs do Lovable AI Gateway). */
export const MODELO_IA_PADRAO = "openai/gpt-6-astra";
export const MODELOS_IA: { id: string; nome: string }[] = [
  { id: "openai/gpt-6-astra", nome: "GPT-6 Astra (OpenAI) — recomendado" },
  { id: "openai/gpt-5.4-mini", nome: "GPT-5.4 mini (OpenAI) — rápido e econômico" },
  { id: "google/gemini-3-flash-preview", nome: "Gemini 3 Flash (Google) — rápido" },
  { id: "google/gemini-3.1-pro-preview", nome: "Gemini 3.1 Pro (Google) — mais completo" },
];

export const nomeTipo = (t: TipoNo) => CATALOGO.find((c) => c.tipo === t)?.nome ?? t;

/** Opções do menu: uma por linha. */
export const opcoesMenu = (texto: unknown): string[] =>
  String(texto ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

/** Casos do Switch: um por linha. */
export const casosSwitch = opcoesMenu;

/** Saídas (alças) de cada bloco. */
export function saidasDoNo(tipo: TipoNo, dados: DadosNo): { id: string; rotulo: string }[] {
  switch (tipo) {
    case "menu":
      if (String(dados["lista_origem"] ?? "").trim()) return [{ id: "selecionado", rotulo: "Item escolhido" }, { id: "invalida", rotulo: "Opção inválida" }];
      return [
        ...opcoesMenu(dados["opcoes"]).map((o, i) => ({ id: `op-${i}`, rotulo: `${i + 1}. ${o}` })),
        { id: "invalida", rotulo: "Opção inválida" },
      ];
    case "condicao":
      return [{ id: "sim", rotulo: "Sim" }, { id: "nao", rotulo: "Não" }];
    case "switch":
      return [...casosSwitch(dados["casos"]).map((c, i) => ({ id: `caso-${i}`, rotulo: c })), { id: "padrao", rotulo: "Padrão" }];
    case "horario":
      return [{ id: "aberto", rotulo: "Aberto" }, { id: "fechado", rotulo: "Fechado" }];
    case "ia":
      return [{ id: "respondeu", rotulo: "Respondeu" }, { id: "nao_sabe", rotulo: "Não soube" }];
    case "http":
      // "Seguir mesmo se falhar": uma única saída (mesmo id, para as ligações existentes continuarem valendo).
      if (dados["sempre_seguir"] === true) return [{ id: "sucesso", rotulo: "Sempre (sucesso ou falha)" }];
      return [{ id: "sucesso", rotulo: "Sucesso" }, { id: "falha", rotulo: "Falha" }];
    case "cnpj":
      return [{ id: "encontrado", rotulo: "Encontrado" }, { id: "nao_encontrado", rotulo: "Não encontrado / inválido" }];
    case "codigo":
      return [{ id: "sucesso", rotulo: "Sucesso" }, { id: "erro", rotulo: "Erro" }];
    case "transbordo":
    case "encerrar":
    case "subfluxo":
      return [];
    default:
      return [{ id: "saida", rotulo: "" }];
  }
}

export const temEntrada = (tipo: TipoNo) => tipo !== "gatilho";

export function dadosPadrao(tipo: TipoNo): DadosNo {
  switch (tipo) {
    case "gatilho": return { gatilho: "mensagem_recebida" };
    case "mensagem": return { texto: "Olá! Seja bem-vindo." };
    case "menu": return { texto: "Como podemos ajudar?", opcoes: "Falar com Comercial\nFalar com Suporte" };
    case "pergunta": return { texto: "Qual é o seu nome?", variavel: "nome" };
    case "condicao": return { variavel: "", operador: "igual", valor: "" };
    case "switch": return { variavel: "opcao", operador: "igual", casos: "Comercial\nSuporte" };
    case "horario": return { inicio: "08:00", fim: "18:00", dias: "seg,ter,qua,qui,sex" };
    case "atraso": return { segundos: 3 };
    case "atribuir": return { modo: "roleta" };
    case "transbordo": return { texto: "Vou te transferir para um atendente." };
    case "encerrar": return { texto: "Obrigado pelo contato!" };
    case "ia": return { modelo: MODELO_IA_PADRAO, instrucoes: "Você é o assistente virtual da empresa. Seja cordial e objetivo.", base_texto: "", base_urls: "", base_arquivos: [] };
    case "http": return { metodo: "GET", url: "https://", cabecalhos: "", corpo: "", variavel: "resposta" };
    case "cnpj": return { origem: "cnpj", prefixo: "empresa" };
    case "codigo": return { codigo: "// input traz todas as variáveis (JSON já convertido)\nconst lista = (input.resposta?.itens ?? [])\n  .map((it, i) => `${i + 1}. ${it.nome}`)\n  .join(\"\\n\");\nreturn { lista };" };
    default: return {};
  }
}

/** Resumo exibido no corpo do bloco. */
export function resumoNo(tipo: TipoNo, d: DadosNo, nomes: { etapa?: string | undefined; quadro?: string | undefined; fluxo?: string | undefined }): string {
  switch (tipo) {
    case "subfluxo": return nomes.fluxo ? `→ ${nomes.fluxo}` : "Escolha o fluxo";
    case "gatilho":
      return d["gatilho"] === "palavra_chave" ? `Palavra-chave: ${d["palavras"] ?? "—"}` : d["gatilho"] === "novo_contato" ? "Novo contato" : "Mensagem recebida";
    case "mensagem": {
      const m = { imagem: "🖼️ Imagem", video: "🎬 Vídeo", documento: "📄 Documento" }[String(d["midia_tipo"] ?? "")];
      return [m && d["midia_url"] ? m : "", String(d["texto"] ?? "")].filter(Boolean).join(" · ");
    }
    case "menu": case "pergunta": case "transbordo": case "encerrar":
      return String(d["texto"] ?? "");
    case "condicao": return `${d["variavel"] || "?"} ${d["operador"] ?? ""} ${d["valor"] ?? ""}`;
    case "switch": return `${d["variavel"] || "?"} → ${casosSwitch(d["casos"]).join(" | ") || "sem casos"}`;
    case "horario": return `${d["inicio"]}–${d["fim"]} (${d["dias"]})`;
    case "atraso": return `${d["segundos"] ?? 0}s`;
    case "kanban": {
      const base = nomes.quadro ? `${nomes.quadro} → ${nomes.etapa ?? "?"}` : "Escolha o quadro";
      const tags = String(d["atalho"] ?? "").split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
      return tags.length ? `${base} · ${tags.map((t) => `#${t}`).join(" ")}` : base;
    }
    case "atribuir": {
      const m = d["modo"] === "roleta" ? "Roleta" : "Fila";
      return nomes.quadro ? `${m} · ${nomes.quadro} → ${nomes.etapa ?? "?"}` : `${m} · ${d["departamento"] || "sem quadro"}`;
    }
    case "campo":
      if (d["modo"] === "json") return `Todos os campos de ${d["origem"] || "?"}${Array.isArray(d["chaves"]) ? ` (${(d["chaves"] as unknown[]).length} campos)` : ""}`;
      if (Array.isArray(d["linhas"]) && (d["linhas"] as unknown[]).length) return `${(d["linhas"] as unknown[]).length} campo(s)`;
      return `${d["template"] && d["template"] !== "todos" ? `[${d["template"]}] ` : ""}${d["chave"] || "?"} = ${d["valor"] ?? ""}`;
    case "http": return `${d["metodo"] ?? "GET"} ${d["url"] ?? ""} → {{${d["variavel"] || "resposta"}}}${d["repetir"] === true ? " · repete se falhar" : ""}${d["sempre_seguir"] === true ? " · segue mesmo com erro" : ""}`;
    case "cnpj": return `{{${d["origem"] || "cnpj"}}} → {{${d["prefixo"] || "empresa"}_razao_social}}…`;
    case "codigo": return String(d["codigo"] ?? "").split("\n").find((l) => l.trim() && !l.trim().startsWith("//")) ?? "Código";
    case "ia": return `${MODELOS_IA.find((m) => m.id === d["modelo"])?.nome.split(" (")[0] ?? "IA"} · ${String(d["instrucoes"] ?? "")}`;
    default: return "";
  }
}
