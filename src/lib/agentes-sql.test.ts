import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const EMP = "00000000-0000-0000-0000-000000000001";
const OUTRA = "00000000-0000-0000-0000-000000000002";
const COND = "00000000-0000-0000-0000-000000000003";
const USU = "00000000-0000-0000-0000-000000000004";
const PERFIL = "00000000-0000-0000-0000-000000000005";
const F_ATEND = "00000000-0000-0000-0000-000000000006";
const ATEND = "00000000-0000-0000-0000-000000000007";
const ATEND_OUTRA = "00000000-0000-0000-0000-000000000008";
const SEGREDO = "fixture-somente-teste";

const RESULTADO = {
  rede: { gateway_ip: "192.168.1.1", latencia_gateway_ms: 2.4, latencia_dns_ms: 11.2, latencia_nuvem_ms: 24.8, perda_pacotes_pct: 0, dns_ok: true },
  servidor: { hostname: "SRV", so: "windows", cpu_pct: 22, ram_pct: 58, disco_pct: 44, temperatura_c: null, uptime_seg: 100 },
  servicos: [
    { nome_tecnico: "MSSQL$SQLEXPRESS", apelido: "Banco", status: "running" },
    { nome_tecnico: "FacialSync", apelido: "Leitor facial", status: "stopped" },
  ],
  equipamentos: [],
};

it("agentes: campos protegidos, chave única, 3 minutos, link público com travas e auto-cura separada", async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('teste.uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    CREATE TABLE empresas(id uuid PRIMARY KEY, nome text, logo text);
    CREATE TABLE perfil(id uuid PRIMARY KEY);
    CREATE TABLE usuarios(id uuid PRIMARY KEY, email text, perfil_id uuid, empresa_id uuid);
    CREATE TABLE funcoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), path text, status boolean DEFAULT true, descricao text, icone text, menu_ativo boolean, ordem int, funcoes_pai_id uuid);
    CREATE TABLE menu(perfil_id uuid, funcoes_id uuid, can_read boolean, can_update boolean, status boolean DEFAULT true, can_create boolean, can_delete boolean);
    CREATE TABLE atendimentos(id uuid PRIMARY KEY, empresa_id uuid);
    CREATE TABLE cond_interfone_segredo(id int PRIMARY KEY, valor text NOT NULL);
    GRANT SELECT ON empresas TO authenticated;
    CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('teste.master', true), '') = 'sim' $$;
    CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('teste.empresa', true), '')::uuid $$;
    CREATE FUNCTION app_empresas_leitura() RETURNS uuid[] LANGUAGE sql STABLE AS $$ SELECT ARRAY[]::uuid[] $$;
    INSERT INTO empresas VALUES ('${EMP}', 'Suporte', NULL), ('${OUTRA}', 'Outra', NULL), ('${COND}', 'Condomínio Teste', 'logo.png');
    INSERT INTO perfil VALUES ('${PERFIL}');
    INSERT INTO usuarios VALUES ('${USU}', 'a@teste.com', '${PERFIL}', '${EMP}');
    INSERT INTO funcoes VALUES ('${F_ATEND}', '/atendimentos', true);
    INSERT INTO menu VALUES ('${PERFIL}', '${F_ATEND}', true, true, true);
    INSERT INTO atendimentos VALUES ('${ATEND}', '${EMP}'), ('${ATEND_OUTRA}', '${OUTRA}');
    INSERT INTO cond_interfone_segredo VALUES (1, '${SEGREDO}');
    SELECT set_config('teste.uid', '${USU}', false), set_config('teste.empresa', '${EMP}', false), set_config('teste.master', 'sim', false);
  `);
  const sql = readFileSync("supabase/sql/conectcon-agentes-watchdog.sql", "utf8");
  await db.exec(sql);
  await db.exec(sql); // reaplicável

  // Menu Agentes: criado uma vez, herdando o que o perfil já tem em Atendimentos.
  const menus = (await db.query<{ can_read: boolean; can_update: boolean }>(
    "SELECT m.can_read, m.can_update FROM menu m JOIN funcoes f ON f.id = m.funcoes_id WHERE f.path = '/agentes'")).rows;
  expect(menus).toEqual([{ can_read: true, can_update: true }]);
  // Agentes fica dentro de Atendimentos (aba), nunca como item solto do menu.
  const pai = (await db.query<{ funcoes_pai_id: string | null }>("SELECT funcoes_pai_id FROM funcoes WHERE path = '/agentes'")).rows;
  expect(pai).toEqual([{ funcoes_pai_id: F_ATEND }]);

  // Chave por empresa: desligada por padrão, e sem ela nem o Master opera agentes dessa empresa.
  const novo = (await db.query<{ id: string }>(
    "INSERT INTO agente_dispositivos(empresa_id, condominio_id, nome) VALUES ($1, $2, 'Antes da chave') RETURNING id", [EMP, COND])).rows[0]!.id;
  await expect(db.query("SELECT agente_token_gerar($1)", [novo])).rejects.toThrow(/não estão ativados/);
  await db.query("DELETE FROM agente_dispositivos WHERE id = $1", [novo]);
  await db.query("UPDATE empresas SET usa_agentes = true WHERE id = $1", [EMP]);

  const um = async <T>(q: string, p: unknown[] = []) => (await db.query<{ r: T }>(q, p)).rows[0]!.r;
  const papel = (r: "authenticated" | "anon" | "postgres") => db.exec(r === "postgres" ? "RESET ROLE" : `SET ROLE ${r}`);
  const ajustar = (chave: string, valor: string) => db.query("SELECT set_config($1, $2, false)", [chave, valor]);
  type J = Record<string, unknown>;

  // Cadastro pela tela: chave, situação e sinal de vida nunca vêm do navegador.
  await papel("authenticated");
  const servicos = JSON.stringify([
    { nome_tecnico: "MSSQL$SQLEXPRESS", apelido: "Banco", permitir_autocura_painel: true, permitir_autocura_publica: false },
    { nome_tecnico: "FacialSync", apelido: "Leitor facial", permitir_autocura_painel: true, permitir_autocura_publica: true },
  ]);
  const id = await um<string>(
    `INSERT INTO agente_dispositivos(empresa_id, condominio_id, nome, token_hash, status, ultimo_heartbeat, servicos_monitorados)
     VALUES ($1, $2, 'Servidor Portaria', 'forjado', 'online', now(), $3::jsonb) RETURNING id AS r`, [EMP, COND, servicos]);
  await db.query("UPDATE agente_dispositivos SET status = 'online', token_hash = 'forjado', empresa_id = $2 WHERE id = $1", [id, OUTRA]);
  const lista = async () => (await db.query<{ status: string; token_hash: string | null; token_prefix: string | null; empresa_id: string }>(
    "SELECT status, token_hash, token_prefix, empresa_id FROM fn_lista_agente_dispositivos()")).rows;
  expect(await lista()).toEqual([{ status: "pendente", token_hash: null, token_prefix: null, empresa_id: EMP }]);

  // Chave do agente: aparece uma vez, o banco guarda só o resumo criptográfico.
  const token = await um<string>("SELECT agente_token_gerar($1) AS r", [id]);
  expect(token).toMatch(/^cc_live_[0-9a-f]{32}$/);
  expect((await lista())[0]).toMatchObject({ token_hash: null, token_prefix: token.slice(0, 12), status: "pendente" });
  await papel("postgres");
  expect(await um<string>("SELECT token_hash AS r FROM agente_dispositivos WHERE id = $1", [id])).not.toContain(token.slice(8));

  // Servidor: sem a chave privada nada passa.
  await papel("anon");
  await expect(db.query("SELECT agente_hub_autenticar('errado', $1)", [token])).rejects.toThrow(/Não autorizado/);
  await expect(db.query("SELECT count(*) FROM agente_dispositivos")).rejects.toThrow(/permission denied/);
  expect(await um<J>("SELECT agente_hub_autenticar($1, $2) AS r", [SEGREDO, `cc_live_${"0".repeat(32)}`])).toEqual({ ok: false });
  expect(await um<J>("SELECT agente_hub_autenticar($1, $2) AS r", [SEGREDO, token])).toMatchObject({ ok: true, dispositivo_id: id });
  expect(await um<J>("SELECT agente_hub_heartbeat($1, $2, $3::jsonb) AS r", [SEGREDO, id, JSON.stringify({ hostname: "SRV-01", metricas: { cpu_pct: 18 } })]))
    .toEqual({ ok: true, gravado: true });
  expect(await um<J>("SELECT agente_hub_heartbeat($1, $2) AS r", [SEGREDO, id])).toEqual({ ok: true, gravado: false });
  await papel("authenticated");
  expect((await lista())[0]?.status).toBe("online");

  // Mais de 3 minutos sem sinal: offline na leitura e nada é disparado.
  await papel("postgres");
  await db.query("UPDATE agente_dispositivos SET ultimo_heartbeat = now() - interval '4 minutes' WHERE id = $1", [id]);
  await papel("authenticated");
  expect((await lista())[0]?.status).toBe("offline");
  await expect(db.query("SELECT agente_diagnostico_criar($1, 'painel', NULL, false, true)", [id])).rejects.toThrow(/sem comunicação/);
  await expect(db.query("SELECT agente_diagnostico_criar($1, 'link_cliente', $2)", [id, ATEND_OUTRA])).rejects.toThrow(/não pertence/);
  const link = await um<{ token_publico: string; diagnostico_id: string }>("SELECT agente_diagnostico_criar($1, 'link_cliente', $2) AS r", [id, ATEND]);

  await papel("anon");
  expect(await um<J>("SELECT iniciar_diagnostico_publico($1) AS r", [link.token_publico])).toEqual({ ok: false, motivo: "offline" });
  await papel("postgres");
  await db.query("UPDATE agente_dispositivos SET ultimo_heartbeat = now() WHERE id = $1", [id]);

  // Página pública: lê só pelo token e vê apenas os serviços liberados ao cliente.
  await papel("anon");
  await expect(db.query("SELECT count(*) FROM agente_diagnosticos")).rejects.toThrow(/permission denied/);
  const visto = await um<J>("SELECT obter_diagnostico_publico($1) AS r", [link.token_publico]);
  expect(visto).toMatchObject({ encontrado: true, status: "aguardando", simulado: false, servicos_restauraveis: ["FacialSync"],
    marca: { nome: "Condomínio Teste", logo: "logo.png" }, dispositivo: { nome: "Servidor Portaria", status: "online" } });
  expect(await um<J>("SELECT solicitar_autocura_publica($1, 'FacialSync') AS r", [link.token_publico])).toEqual({ ok: false, motivo: "estado" });

  // Clique repetido não duplica o comando.
  const inicio = await um<{ ok: boolean; comando_id: string }>("SELECT iniciar_diagnostico_publico($1) AS r", [link.token_publico]);
  expect(inicio.ok).toBe(true);
  expect(await um<J>("SELECT iniciar_diagnostico_publico($1) AS r", [link.token_publico])).toMatchObject({ ok: true, em_andamento: true, comando_id: inicio.comando_id });

  // Cada comando sai uma única vez.
  const reservado = await um<J[]>("SELECT agente_hub_comandos_reservar($1, $2) AS r", [SEGREDO, inicio.comando_id]);
  expect(reservado).toHaveLength(1);
  expect(reservado[0]).toMatchObject({ comando_id: inicio.comando_id, tipo: "RUN_DIAGNOSTIC", simulado: false, restaurados: [] });
  expect(await um<J[]>("SELECT agente_hub_comandos_reservar($1, $2) AS r", [SEGREDO, inicio.comando_id])).toEqual([]);

  // Resultado gravado uma vez; repetição não reescreve.
  const concluir = (cmd: string, status: string, resposta: unknown, resumo: string | null) =>
    um<J>("SELECT agente_hub_comando_concluir($1, $2, $3, $4::jsonb, $5) AS r", [SEGREDO, cmd, status, JSON.stringify(resposta), resumo]);
  expect(await concluir(inicio.comando_id, "executado", RESULTADO, "critico")).toMatchObject({ ok: true, aplicado: true });
  expect(await concluir(inicio.comando_id, "erro", { mensagem: "x" }, null)).toMatchObject({ ok: true, aplicado: false });
  expect(await um<J>("SELECT obter_diagnostico_publico($1) AS r", [link.token_publico])).toMatchObject({ status: "concluido", resumo_saude: "critico" });

  // Auto-cura no link: só o que foi liberado ao cliente, um pedido por vez.
  expect(await um<J>("SELECT solicitar_autocura_publica($1, 'MSSQL$SQLEXPRESS') AS r", [link.token_publico])).toEqual({ ok: false, motivo: "servico" });
  expect(await um<J>("SELECT solicitar_autocura_publica($1, 'cmd.exe') AS r", [link.token_publico])).toEqual({ ok: false, motivo: "servico" });
  const cura = await um<{ ok: boolean; comando_id: string }>("SELECT solicitar_autocura_publica($1, 'FacialSync') AS r", [link.token_publico]);
  expect(cura.ok).toBe(true);
  expect(await um<J>("SELECT solicitar_autocura_publica($1, 'FacialSync') AS r", [link.token_publico])).toEqual({ ok: false, motivo: "em_andamento" });
  await um<J[]>("SELECT agente_hub_comandos_reservar($1, $2) AS r", [SEGREDO, cura.comando_id]);
  const curado = await concluir(cura.comando_id, "executado", { status_final: "running", mensagem: "ok" }, null);
  expect(curado).toMatchObject({ aplicado: true, tipo: "RESTART_SERVICE", diagnostico_id: link.diagnostico_id });
  expect((curado["resultado"] as typeof RESULTADO).servicos.map((s) => s.status)).toEqual(["running", "running"]);
  expect(await um<boolean>("SELECT agente_hub_diagnostico_resumo($1, $2, 'saudavel') AS r", [SEGREDO, link.diagnostico_id])).toBe(true);
  const depois = await um<{ acoes_autocura: J[]; resumo_saude: string }>("SELECT obter_diagnostico_publico($1) AS r", [link.token_publico]);
  expect(depois.resumo_saude).toBe("saudavel");
  expect(depois.acoes_autocura).toHaveLength(1);
  expect(depois.acoes_autocura[0]).toMatchObject({ servico: "FacialSync", origem: "publico", status: "executado" });
  expect(await um<J>("SELECT solicitar_autocura_publica($1, 'FacialSync') AS r", [link.token_publico])).toEqual({ ok: false, motivo: "aguarde" });

  // Painel: reinício exige alterar em Agentes; quem só atende gera o link, mas não reinicia.
  await papel("authenticated");
  expect(await um<J>("SELECT agente_servico_reiniciar($1, 'MSSQL$SQLEXPRESS') AS r", [id])).toMatchObject({ simulado: false });
  await expect(db.query("SELECT agente_servico_reiniciar($1, 'MSSQL$SQLEXPRESS')", [id])).rejects.toThrow(/em andamento/);
  await expect(db.query("SELECT agente_servico_reiniciar($1, 'Spooler')", [id])).rejects.toThrow(/não está liberado/);
  // Perfil com "Alterar" retirado em Agentes (Perfil de Acesso): continua atendendo, mas não reinicia nem troca a chave.
  await papel("postgres");
  await db.exec("UPDATE menu SET can_update = false WHERE funcoes_id = (SELECT id FROM funcoes WHERE path = '/agentes')");
  await papel("authenticated");
  await ajustar("teste.master", "nao");
  await expect(db.query("SELECT agente_servico_reiniciar($1, 'FacialSync')", [id])).rejects.toThrow(/permissão/);
  await expect(db.query("SELECT agente_token_gerar($1)", [id])).rejects.toThrow(/permissão/);
  const simulado = await um<{ simulado: boolean; comando_id: string | null; diagnostico_id: string }>("SELECT agente_diagnostico_criar($1, 'painel', NULL, true, true) AS r", [id]);
  expect(simulado.simulado).toBe(true);
  await papel("anon");
  // O serviço externo nunca recebe simulação.
  expect(await um<J[]>("SELECT agente_hub_comandos_reservar($1, NULL, $2, true) AS r", [SEGREDO, id])).toHaveLength(1);
  expect((await um<J[]>("SELECT agente_hub_comandos_reservar($1, $2) AS r", [SEGREDO, simulado.comando_id]))[0]).toMatchObject({ simulado: true });

  // Outra empresa não enxerga nem opera.
  await papel("authenticated");
  await ajustar("teste.empresa", OUTRA);
  expect(await lista()).toEqual([]);
  expect((await db.query("SELECT id FROM fn_lista_agente_diagnosticos()")).rows).toEqual([]);
  await expect(db.query("SELECT agente_diagnostico_criar($1)", [id])).rejects.toThrow(/não encontrado/);
  await expect(db.query("SELECT agente_diagnostico_revogar($1)", [link.diagnostico_id])).rejects.toThrow(/não encontrado/);
  await ajustar("teste.empresa", EMP);

  // Sem resposta em 2 minutos deixa de ficar "em andamento"; link cancelado some.
  await papel("postgres");
  await db.exec("UPDATE agente_comandos SET created_at = now() - interval '3 minutes' WHERE status IN ('pendente', 'enviado')");
  await db.query("UPDATE agente_diagnosticos SET iniciado_em = now() - interval '3 minutes' WHERE status = 'executando'");
  await papel("anon");
  await um<J>("SELECT obter_diagnostico_publico($1) AS r", [link.token_publico]);
  await papel("postgres");
  expect(await um<number>("SELECT count(*)::int AS r FROM agente_comandos WHERE status IN ('pendente', 'enviado')")).toBe(0);
  expect(await um<string>("SELECT status AS r FROM agente_diagnosticos WHERE id = $1", [simulado.diagnostico_id])).toBe("timeout");
  await papel("authenticated");
  expect(await um<boolean>("SELECT agente_diagnostico_revogar($1) AS r", [link.diagnostico_id])).toBe(true);
  await papel("anon");
  expect(await um<J>("SELECT obter_diagnostico_publico($1) AS r", [link.token_publico])).toEqual({ encontrado: false });
  expect(await um<J>("SELECT iniciar_diagnostico_publico($1) AS r", [link.token_publico])).toEqual({ ok: false, motivo: "link" });
  await db.close();
}, 60_000);
