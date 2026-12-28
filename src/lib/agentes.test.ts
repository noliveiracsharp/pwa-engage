import { describe, expect, it } from "vitest";
import {
  calcularSaudeDiagnostico, comandosInstalacao, lerResultadoDiagnostico, linkDiagnostico, normalizarServicos,
  resultadoSimulado, statusAgente, tokenAgenteValido, validarServicoWhitelist, type ResultadoDiagnostico,
} from "./agentes";

const base = (): ResultadoDiagnostico => ({
  rede: { gateway_ip: "192.168.1.1", latencia_gateway_ms: 2.4, latencia_dns_ms: 11.2, latencia_nuvem_ms: 24.8, perda_pacotes_pct: 0, dns_ok: true },
  servidor: { hostname: "SRV-PORTARIA-01", so: "windows", cpu_pct: 22, ram_pct: 58, disco_pct: 44, temperatura_c: null, uptime_seg: 172800 },
  servicos: [{ nome_tecnico: "W3SVC", apelido: "Servidor Web (IIS)", status: "running", permitir_autocura: true }],
  equipamentos: Array.from({ length: 10 }, (_, i) => ({
    ip: `192.168.1.${50 + i}`, mac: null, fabricante: null, nome_esperado: `Equipamento ${i + 1}`, online: true, latencia_ms: 3, portas_abertas: [80],
  })),
});
const comOffline = (qtd: number) => {
  const r = base();
  r.equipamentos.slice(0, qtd).forEach((e) => { e.online = false; });
  return r;
};

describe("calcularSaudeDiagnostico", () => {
  it("tudo de pé é saudável, inclusive sem equipamentos cadastrados", () => {
    expect(calcularSaudeDiagnostico(base())).toBe("saudavel");
    expect(calcularSaudeDiagnostico({ ...base(), equipamentos: [] })).toBe("saudavel");
  });

  it("internet fora é crítico", () => {
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, dns_ok: false } })).toBe("critico");
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, latencia_nuvem_ms: null } })).toBe("critico");
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, perda_pacotes_pct: 100 } })).toBe("critico");
  });

  it("serviço parado é crítico; situação indefinida pede atenção", () => {
    const parado = base();
    parado.servicos.push({ nome_tecnico: "MSSQL$SQLEXPRESS", apelido: "Banco", status: "stopped", permitir_autocura: true });
    expect(calcularSaudeDiagnostico(parado)).toBe("critico");
    const pausado = base();
    pausado.servicos.push({ nome_tecnico: "Spooler", apelido: "Impressão", status: "paused", permitir_autocura: false });
    expect(calcularSaudeDiagnostico(pausado)).toBe("atencao");
  });

  it("mais de 20% dos equipamentos offline é crítico; até 20% é atenção", () => {
    expect(calcularSaudeDiagnostico(comOffline(1))).toBe("atencao");
    expect(calcularSaudeDiagnostico(comOffline(2))).toBe("atencao");
    expect(calcularSaudeDiagnostico(comOffline(3))).toBe("critico");
  });

  it("latência da nuvem acima de 120 ms ou perda acima de 2% pede atenção", () => {
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, latencia_nuvem_ms: 120 } })).toBe("saudavel");
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, latencia_nuvem_ms: 121 } })).toBe("atencao");
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, perda_pacotes_pct: 2 } })).toBe("saudavel");
    expect(calcularSaudeDiagnostico({ ...base(), rede: { ...base().rede, perda_pacotes_pct: 2.5 } })).toBe("atencao");
  });
});

describe("validarServicoWhitelist", () => {
  const servicos = [
    { nome_tecnico: "MSSQL$SQLEXPRESS", apelido: "Banco", permitir_autocura_painel: true, permitir_autocura_publica: false },
    { nome_tecnico: "FacialSync", apelido: "Leitor facial", permitir_autocura_painel: true, permitir_autocura_publica: true },
    { nome_tecnico: "W3SVC", apelido: "IIS", permitir_autocura: true },
    { nome_tecnico: "Spooler", apelido: "Impressão", permitir_autocura_painel: false },
  ];

  it("o link do cliente só restaura o que foi liberado para ele", () => {
    expect(validarServicoWhitelist(servicos, "FacialSync", "publica")).toBe(true);
    expect(validarServicoWhitelist(servicos, "MSSQL$SQLEXPRESS", "publica")).toBe(false);
    expect(validarServicoWhitelist(servicos, "MSSQL$SQLEXPRESS", "painel")).toBe(true);
  });

  it("o campo antigo vale só para o painel", () => {
    expect(validarServicoWhitelist(servicos, "W3SVC", "painel")).toBe(true);
    expect(validarServicoWhitelist(servicos, "W3SVC", "publica")).toBe(false);
  });

  it("serviço fora da lista, bloqueado, vazio ou lista inválida nunca passa", () => {
    expect(validarServicoWhitelist(servicos, "Spooler")).toBe(false);
    expect(validarServicoWhitelist(servicos, "cmd.exe")).toBe(false);
    expect(validarServicoWhitelist(servicos, "")).toBe(false);
    expect(validarServicoWhitelist(null, "W3SVC")).toBe(false);
    expect(validarServicoWhitelist([{ nome_tecnico: "X", permitir_autocura_publica: "true" }], "X", "publica")).toBe(false);
  });

  it("normaliza apelido ausente e ignora itens sem nome", () => {
    expect(normalizarServicos([{ nome_tecnico: " W3SVC " }, { apelido: "sem nome" }, 5])).toEqual([
      { nome_tecnico: "W3SVC", apelido: "W3SVC", permitir_autocura_painel: false, permitir_autocura_publica: false },
    ]);
  });
});

describe("statusAgente", () => {
  const agora = new Date("2026-12-28T12:00:00Z");
  const ha = (seg: number) => new Date(agora.getTime() - seg * 1000).toISOString();

  it("fica online até 3 minutos sem sinal e offline depois", () => {
    expect(statusAgente({ ativo: true, temToken: true, ultimoHeartbeat: ha(60) }, agora)).toBe("online");
    expect(statusAgente({ ativo: true, temToken: true, ultimoHeartbeat: ha(179) }, agora)).toBe("online");
    expect(statusAgente({ ativo: true, temToken: true, ultimoHeartbeat: ha(180) }, agora)).toBe("offline");
  });

  it("sem chave ou sem nenhum sinal fica pendente; desativado fica offline", () => {
    expect(statusAgente({ ativo: true, temToken: false, ultimoHeartbeat: ha(10) }, agora)).toBe("pendente");
    expect(statusAgente({ ativo: true, temToken: true, ultimoHeartbeat: null }, agora)).toBe("pendente");
    expect(statusAgente({ ativo: false, temToken: true, ultimoHeartbeat: ha(10) }, agora)).toBe("offline");
  });
});

describe("links, chave e contrato", () => {
  it("monta o link e os comandos com o endereço em uso", () => {
    expect(linkDiagnostico("https://homolog.conectcon.app/", "abc")).toBe("https://homolog.conectcon.app/diagnostico/abc");
    const c = comandosInstalacao("https://conectcon.app", "cc_live_x");
    expect(c.windows).toBe("conectcon-agente.exe install --token=cc_live_x --hub=wss://conectcon.app/ws/agente");
    expect(c.linux).toBe("curl -sSL https://conectcon.app/downloads/install.sh | sudo bash -s cc_live_x");
  });

  it("reconhece o formato da chave do agente", () => {
    expect(tokenAgenteValido(`cc_live_${"a1".repeat(16)}`)).toBe(true);
    expect(tokenAgenteValido("cc_live_curto")).toBe(false);
    expect(tokenAgenteValido(`cc_test_${"a1".repeat(16)}`)).toBe(false);
  });

  it("recusa resultado fora do contrato e aceita o exemplo do PRD", () => {
    expect(lerResultadoDiagnostico({ status_final: "running" })).toBeNull();
    expect(lerResultadoDiagnostico({ ...base(), rede: { dns_ok: "sim" } })).toBeNull();
    const lido = lerResultadoDiagnostico({
      rede: { gateway_ip: "192.168.1.1", latencia_gateway_ms: 2.4, latencia_dns_ms: 11.2, latencia_nuvem_ms: 24.8, perda_pacotes_pct: 0, dns_ok: true },
      servidor: { hostname: "SRV-PORTARIA-01", so: "windows", cpu_pct: 22, ram_pct: 58, disco_pct: 44, temperatura_c: null, uptime_seg: 172800 },
      servicos: [
        { nome_tecnico: "W3SVC", apelido: "Servidor Web (IIS)", status: "running", permitir_autocura: true },
        { nome_tecnico: "MSSQL$SQLEXPRESS", apelido: "Banco SQL Server Express", status: "stopped", permitir_autocura: true },
      ],
      equipamentos: [
        { ip: "192.168.1.50", mac: "AA:BB:CC:11:22:33", fabricante: "Control iD", nome_esperado: "Facial Portão 1", online: true, latencia_ms: 3.1, portas_abertas: [80, 443] },
        { ip: "192.168.1.54", mac: "DD:EE:FF:44:55:66", fabricante: "Hikvision", nome_esperado: "Câmera Garagem", online: false, latencia_ms: null, portas_abertas: [] },
      ],
    });
    expect(lido).not.toBeNull();
    expect(calcularSaudeDiagnostico(lido!)).toBe("critico");
  });
});

describe("resultadoSimulado", () => {
  it("traz 1 serviço parado e 1 equipamento offline, usando o cadastro do agente", () => {
    const r = resultadoSimulado(
      [{ nome_tecnico: "W3SVC", apelido: "IIS" }, { nome_tecnico: "FacialSync", apelido: "Leitor facial" }],
      [{ nome: "Facial 1", ip: "10.0.0.5", portas: [80] }, { nome: "Câmera", ip: "10.0.0.6" }],
    );
    expect(r.servicos.map((s) => s.status)).toEqual(["running", "stopped"]);
    expect(r.equipamentos.map((e) => e.online)).toEqual([true, false]);
    expect(lerResultadoDiagnostico(r)).not.toBeNull();
    expect(calcularSaudeDiagnostico(r)).toBe("critico");
  });

  it("serviço restaurado na simulação volta como ativo; sem cadastro usa o exemplo", () => {
    const r = resultadoSimulado([], [], ["MSSQL$SQLEXPRESS"]);
    expect(r.servicos.map((s) => s.status)).toEqual(["running", "running"]);
    expect(r.equipamentos).toHaveLength(2);
  });
});

import {
  ajustarChaves, descricaoOsEquipamento, lerAcoesAutocura, lerPortas, linkDiagnosticoAtivo, mensagemLinkDiagnostico, reinicioEmAndamento, validarAgente,
} from "./agentes";

describe("telas do Watchdog", () => {
  const svc = { nome_tecnico: "W3SVC", apelido: "IIS", permitir_autocura_painel: false, permitir_autocura_publica: false };

  it("liberar para o cliente libera para a equipe; tirar da equipe tira do cliente", () => {
    expect(ajustarChaves(svc, "publica", true)).toMatchObject({ permitir_autocura_painel: true, permitir_autocura_publica: true });
    const ambos = ajustarChaves(svc, "publica", true);
    expect(ajustarChaves(ambos, "painel", false)).toMatchObject({ permitir_autocura_painel: false, permitir_autocura_publica: false });
    expect(ajustarChaves(ambos, "publica", false)).toMatchObject({ permitir_autocura_painel: true, permitir_autocura_publica: false });
    expect(ajustarChaves(svc, "painel", true)).toMatchObject({ permitir_autocura_painel: true, permitir_autocura_publica: false });
  });

  it("valida o cadastro do agente", () => {
    const ok = { nome: "Portaria", condominio_id: "c1", servicos: [svc], equipamentos: [{ nome: "Facial", ip: "192.168.1.50", mac: "", portas: [80] }] };
    expect(validarAgente(ok)).toBeNull();
    expect(validarAgente({ ...ok, nome: " " })).toMatch(/nome do agente/);
    expect(validarAgente({ ...ok, condominio_id: "" })).toMatch(/condomínio/);
    expect(validarAgente({ ...ok, servicos: [svc, svc] })).toMatch(/repetidos/);
    expect(validarAgente({ ...ok, servicos: [{ ...svc, permitir_autocura_publica: true }] })).toMatch(/equipe/);
    expect(validarAgente({ ...ok, equipamentos: [{ nome: "X", ip: "192.168.1.999", mac: "", portas: [] }] })).toMatch(/IP válido/);
  });

  it("lê portas digitadas", () => {
    expect(lerPortas("80, 443;554 abc 70000 80")).toEqual([80, 443, 554]);
  });

  it("link vale 24 horas e pode ser cancelado", () => {
    const agora = new Date("2026-12-28T12:00:00Z");
    expect(linkDiagnosticoAtivo({ revogado_em: null, expira_em: "2026-12-29T11:59:00Z" }, agora)).toBe(true);
    expect(linkDiagnosticoAtivo({ revogado_em: null, expira_em: "2026-12-28T12:00:00Z" }, agora)).toBe(false);
    expect(linkDiagnosticoAtivo({ revogado_em: "2026-12-28T11:00:00Z", expira_em: "2026-12-29T11:59:00Z" }, agora)).toBe(false);
    expect(linkDiagnosticoAtivo({ revogado_em: null, expira_em: null }, agora)).toBe(false);
  });

  it("mensagem ao cliente identifica a simulação", () => {
    const real = mensagemLinkDiagnostico("Ana", "https://x/diagnostico/t", false);
    expect(real).toContain("Olá Ana!");
    expect(real).toContain("https://x/diagnostico/t");
    expect(real).not.toMatch(/simulação/i);
    expect(mensagemLinkDiagnostico("", "https://x/diagnostico/t", true)).toMatch(/modo simulação/);
  });

  it("descreve o equipamento offline para a ordem de manutenção", () => {
    const e = { ip: "192.168.1.54", mac: "DD:EE", fabricante: null, nome_esperado: "Câmera Garagem", online: false, latencia_ms: null, portas_abertas: [] };
    const t = descricaoOsEquipamento(e, "Servidor Portaria", null);
    expect(t).toContain("Câmera Garagem (IP 192.168.1.54, MAC DD:EE)");
    expect(t).toContain('"Servidor Portaria"');
  });

  it("reconhece reinício em andamento", () => {
    const acoes = lerAcoesAutocura([
      { comando_id: "1", servico: "W3SVC", origem: "publico", status: "enviado" },
      { comando_id: "2", servico: "SQL", origem: "painel", status: "executado" },
      { servico: "sem id" },
    ]);
    expect(acoes).toHaveLength(2);
    expect(reinicioEmAndamento(acoes, "W3SVC")).toBe(true);
    expect(reinicioEmAndamento(acoes, "SQL")).toBe(false);
  });
});
