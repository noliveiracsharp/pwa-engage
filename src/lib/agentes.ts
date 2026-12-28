import { z } from "zod";

/**
 * ConectCon Watchdog — regras puras dos agentes de diagnóstico e auto-cura.
 * As travas de segurança (quem pode reiniciar, limites e prazos) são aplicadas no banco
 * (supabase/sql/conectcon-agentes-watchdog.sql); aqui ficam as mesmas regras para a tela e o servidor.
 */

/** Sem sinal de vida por mais que isso, o agente é tratado como offline. */
export const LIMITE_OFFLINE_SEG = 180;

export type SistemaAgente = "windows" | "linux_arm64" | "linux_amd64";
export type StatusAgente = "pendente" | "online" | "offline";
export type SaudeDiagnostico = "saudavel" | "atencao" | "critico";
export type OrigemAutocura = "painel" | "publica";

/** Serviço acompanhado no servidor local, com as duas chaves de auto-cura. */
export type ServicoMonitorado = {
  nome_tecnico: string;
  apelido: string;
  /** A equipe pode reiniciar pelo painel. */
  permitir_autocura_painel: boolean;
  /** O cliente pode reiniciar pelo link público. */
  permitir_autocura_publica: boolean;
};

export type EquipamentoEsperado = { nome: string; ip: string; mac: string; portas: number[] };

const numero = z.number().finite().nullable().default(null);
const texto = (max: number) => z.string().max(max).nullable().default(null);

/** Contrato do resultado devolvido pelo agente (seção 3.5 do PRD). */
export const resultadoDiagnosticoSchema = z.object({
  rede: z.object({
    gateway_ip: texto(60),
    latencia_gateway_ms: numero,
    latencia_dns_ms: numero,
    latencia_nuvem_ms: numero,
    perda_pacotes_pct: numero,
    dns_ok: z.boolean(),
  }),
  servidor: z.object({
    hostname: texto(200),
    so: z.string().max(40).default(""),
    cpu_pct: numero,
    ram_pct: numero,
    disco_pct: numero,
    temperatura_c: numero,
    uptime_seg: numero,
  }),
  servicos: z.array(z.object({
    nome_tecnico: z.string().min(1).max(200),
    apelido: z.string().max(200).default(""),
    status: z.string().max(40),
    permitir_autocura: z.boolean().default(false),
  })).max(200),
  equipamentos: z.array(z.object({
    ip: z.string().max(60),
    mac: texto(40),
    fabricante: texto(120),
    nome_esperado: texto(200),
    online: z.boolean(),
    latencia_ms: numero,
    portas_abertas: z.array(z.number().int().min(0).max(65535)).max(100).default([]),
  })).max(2000),
});

export type ResultadoDiagnostico = z.infer<typeof resultadoDiagnosticoSchema>;

/** Lê o resultado recebido; devolve null quando não segue o contrato. */
export function lerResultadoDiagnostico(valor: unknown): ResultadoDiagnostico | null {
  const r = resultadoDiagnosticoSchema.safeParse(valor);
  return r.success ? r.data : null;
}

export type EstadoServico = "ativo" | "parado" | "indefinido";

/** "running" está de pé, "stopped" está parado; qualquer outra situação (pausado, iniciando, desconhecido) pede atenção. */
export function estadoServico(status: string): EstadoServico {
  const s = status.trim().toLowerCase();
  if (s === "running") return "ativo";
  if (s === "stopped") return "parado";
  return "indefinido";
}

/**
 * Faixa de saúde do diagnóstico.
 * Crítico: internet fora, serviço parado ou mais de 20% dos equipamentos offline.
 * Atenção: latência da nuvem acima de 120 ms, perda acima de 2%, 1 ou mais equipamentos offline, ou serviço em situação indefinida.
 */
export function calcularSaudeDiagnostico(r: ResultadoDiagnostico): SaudeDiagnostico {
  const perda = r.rede.perda_pacotes_pct ?? 0;
  const internetFora = !r.rede.dns_ok || r.rede.latencia_nuvem_ms == null || perda >= 100;
  const estados = r.servicos.map((s) => estadoServico(s.status));
  const total = r.equipamentos.length;
  const offline = r.equipamentos.filter((e) => !e.online).length;
  if (internetFora || estados.includes("parado") || (total > 0 && offline / total > 0.2)) return "critico";
  if ((r.rede.latencia_nuvem_ms ?? 0) > 120 || perda > 2 || offline >= 1 || estados.includes("indefinido")) return "atencao";
  return "saudavel";
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Lista salva no agente → serviços com as duas chaves. O campo antigo `permitir_autocura` vale só para o painel. */
export function normalizarServicos(valor: unknown): ServicoMonitorado[] {
  if (!Array.isArray(valor)) return [];
  const lista: ServicoMonitorado[] = [];
  for (const item of valor) {
    const o = objeto(item);
    const nome = typeof o?.["nome_tecnico"] === "string" ? o["nome_tecnico"].trim() : "";
    if (!o || !nome) continue;
    const painel = o["permitir_autocura_painel"] ?? o["permitir_autocura"];
    lista.push({
      nome_tecnico: nome,
      apelido: typeof o["apelido"] === "string" && o["apelido"].trim() ? o["apelido"].trim() : nome,
      permitir_autocura_painel: painel === true,
      permitir_autocura_publica: o["permitir_autocura_publica"] === true,
    });
  }
  return lista;
}

/** Só serviços cadastrados e liberados para a origem aceitam auto-cura. Mesma regra de _agente_servico_liberado. */
export function validarServicoWhitelist(servicosMonitorados: unknown, nomeTecnico: string, origem: OrigemAutocura = "painel"): boolean {
  if (!nomeTecnico) return false;
  const s = normalizarServicos(servicosMonitorados).find((x) => x.nome_tecnico === nomeTecnico);
  if (!s) return false;
  return origem === "publica" ? s.permitir_autocura_publica : s.permitir_autocura_painel;
}

export function normalizarEquipamentos(valor: unknown): EquipamentoEsperado[] {
  if (!Array.isArray(valor)) return [];
  const lista: EquipamentoEsperado[] = [];
  for (const item of valor) {
    const o = objeto(item);
    const ip = typeof o?.["ip"] === "string" ? o["ip"].trim() : "";
    if (!o || !ip) continue;
    const portas = Array.isArray(o["portas"]) ? o["portas"].filter((p): p is number => Number.isInteger(p) && p >= 0 && p <= 65535) : [];
    lista.push({
      nome: typeof o["nome"] === "string" && o["nome"].trim() ? o["nome"].trim() : ip,
      ip,
      mac: typeof o["mac"] === "string" ? o["mac"].trim() : "",
      portas,
    });
  }
  return lista;
}

/** Situação do agente pela regra dos 3 minutos. Mesma regra de _agente_status no banco. */
export function statusAgente(
  a: { ativo: boolean; temToken: boolean; ultimoHeartbeat: string | null },
  agora: Date = new Date(),
): StatusAgente {
  if (!a.ativo) return "offline";
  const sinal = a.ultimoHeartbeat ? new Date(a.ultimoHeartbeat).getTime() : NaN;
  if (!a.temToken || Number.isNaN(sinal)) return "pendente";
  return agora.getTime() - sinal < LIMITE_OFFLINE_SEG * 1000 ? "online" : "offline";
}

export const tokenAgenteValido = (t: string): boolean => /^cc_live_[0-9a-f]{32}$/.test(t);

/** Link público do diagnóstico. `origem` vem de origemPublica(), para homologação e produção gerarem o próprio endereço. */
export function linkDiagnostico(origem: string, tokenPublico: string): string {
  return `${origem.replace(/\/+$/, "")}/diagnostico/${tokenPublico}`;
}

/** Comandos prontos para instalar o agente, exibidos uma única vez com a chave completa. */
export function comandosInstalacao(origem: string, token: string): { windows: string; linux: string } {
  const base = origem.replace(/\/+$/, "");
  const ws = `${base.replace(/^http/i, "ws")}/ws/agente`;
  return {
    windows: `conectcon-agente.exe install --token=${token} --hub=${ws}`,
    linux: `curl -sSL ${base}/downloads/install.sh | sudo bash -s ${token}`,
  };
}

const EXEMPLO_SERVICOS = [
  { nome_tecnico: "W3SVC", apelido: "Servidor Web (IIS)" },
  { nome_tecnico: "MSSQL$SQLEXPRESS", apelido: "Banco SQL Server Express" },
];
const EXEMPLO_EQUIPAMENTOS: EquipamentoEsperado[] = [
  { nome: "Facial Portão 1", ip: "192.168.1.50", mac: "AA:BB:CC:11:22:33", portas: [80, 443] },
  { nome: "Câmera Garagem", ip: "192.168.1.54", mac: "DD:EE:FF:44:55:66", portas: [80, 554] },
];

/**
 * Resultado de mentira para o Modo Simulação: usa os serviços e equipamentos cadastrados no agente
 * (ou um exemplo), com o último serviço parado e o último equipamento offline.
 * Serviços em `restaurados` (reinício simulado já concluído) voltam como ativos.
 */
export function resultadoSimulado(servicosMonitorados: unknown, equipamentosEsperados: unknown, restaurados: string[] = []): ResultadoDiagnostico {
  const cadastrados = normalizarServicos(servicosMonitorados);
  const servicos = cadastrados.length ? cadastrados : normalizarServicos(EXEMPLO_SERVICOS);
  const esperados = normalizarEquipamentos(equipamentosEsperados);
  const equipamentos = esperados.length ? esperados : EXEMPLO_EQUIPAMENTOS;
  return {
    rede: { gateway_ip: "192.168.1.1", latencia_gateway_ms: 2.4, latencia_dns_ms: 11.2, latencia_nuvem_ms: 24.8, perda_pacotes_pct: 0, dns_ok: true },
    servidor: { hostname: "SIMULACAO", so: "windows", cpu_pct: 22, ram_pct: 58, disco_pct: 44, temperatura_c: null, uptime_seg: 172800 },
    servicos: servicos.map((s, i) => ({
      nome_tecnico: s.nome_tecnico,
      apelido: s.apelido,
      status: i === servicos.length - 1 && !restaurados.includes(s.nome_tecnico) ? "stopped" : "running",
      permitir_autocura: s.permitir_autocura_painel,
    })),
    equipamentos: equipamentos.map((e, i) => {
      const online = i !== equipamentos.length - 1;
      return {
        ip: e.ip, mac: e.mac || null, fabricante: null, nome_esperado: e.nome, online,
        latencia_ms: online ? 3.1 : null, portas_abertas: online ? e.portas : [],
      };
    }),
  };
}

/** Por que um comando não saiu. Devolvido pelo servidor, nunca com detalhes internos. */
export type FalhaDespacho = "servidor_nao_configurado" | "hub_nao_configurado" | "hub_indisponivel" | "nao_encontrado" | "banco";

export function mensagemFalhaDespacho(f: FalhaDespacho): string {
  switch (f) {
    case "servidor_nao_configurado":
      return "O servidor do ConectCon está sem a chave de comunicação com o banco (INTERFONE_WHATS_SEGREDO). Avise o responsável pela hospedagem.";
    case "hub_nao_configurado":
      return "O serviço que conversa com os agentes ainda não foi configurado neste ambiente (AGENTE_HUB_URL e AGENTE_HUB_SEGREDO). Use a simulação para testar ou configure o serviço.";
    case "hub_indisponivel":
      return "O serviço que conversa com os agentes não respondeu. Nada foi repetido automaticamente; tente novamente em instantes.";
    case "nao_encontrado":
      return "Este pedido já foi enviado ou não existe mais.";
    case "banco":
      return "Não foi possível registrar o pedido. Confira se o script de Agentes foi executado no banco.";
  }
}

/** Texto do motivo quando a página pública não pode iniciar o diagnóstico ou restaurar um serviço. */
export function mensagemMotivoPublico(motivo: string): string {
  switch (motivo) {
    case "link": return "Este link expirou ou foi cancelado. Peça um novo link ao suporte.";
    case "inativo": return "Este servidor não está mais sendo monitorado. Fale com o suporte.";
    case "offline": return "O servidor local está sem comunicação. Verifique se ele está ligado e com internet e tente de novo.";
    case "aguarde": return "Aguarde um instante antes de tentar novamente.";
    case "limite": return "O limite de tentativas deste link foi atingido. Fale com o suporte.";
    case "em_andamento": return "Já existe uma tentativa de restauração em andamento para este serviço.";
    case "servico": return "Este serviço só pode ser restaurado pela equipe de suporte.";
    case "estado": return "Execute o diagnóstico antes de restaurar um serviço.";
    default: return "Não foi possível concluir. Tente novamente ou fale com o suporte.";
  }
}
