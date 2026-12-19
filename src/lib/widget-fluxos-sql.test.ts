import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, it, expect } from "vitest";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const SEGREDO = "segredo-do-servidor";
const SESSAO = "s".repeat(40);
const INST = id(1), EMP = id(2), FLUXO = id(3), QUADRO = id(4), ENCERRADO = id(5), ALHEIO = id(6), ATENDENTE = id(7);
type Ret = { encerrada?: boolean; limite?: boolean; token?: string | null; nome?: string; telefone?: string; fluxo: { id: string } | null; execucao: { id: string; no_atual: string } | null };

async function banco(config: Record<string, unknown> = {}) {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE empresas_instancias(id uuid PRIMARY KEY,empresa_id uuid,nome text,tipo text,status boolean,widget_config jsonb NOT NULL DEFAULT '{}',webhook_token text);
    CREATE TABLE pessoas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),nome text,telefone text,empresa_id uuid,status boolean);
    CREATE TABLE kanban_nome(id uuid,empresa_id uuid,created_at timestamptz DEFAULT now());
    CREATE TABLE kanban_etapas(id uuid,kanban_nome_id uuid,is_default_encerrado boolean);
    CREATE TABLE atendimentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pessoas_id uuid,instancia_id uuid,empresa_id uuid,kanban_nome_id uuid NOT NULL,kanban_etapa_id uuid,
      modo_atendimento text,modo text,widget_sessao text,canal text,protocolo text,encerrado_em timestamptz,created_at timestamptz DEFAULT now(),updated_at timestamptz,dt_ultimo_whatsapp timestamptz);
    CREATE TABLE atendimentos_mensagem(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),atendimento_id uuid,mensagem text,usuario_id uuid,msg_interna boolean,oculta_para_atendente boolean,
      midia_url text,empresa_id uuid,instancia_id uuid,status_envio text,created_at timestamptz DEFAULT now());
    CREATE TABLE fluxos_atendimento(id uuid PRIMARY KEY,empresa_id uuid,nome text,ativo boolean,nos jsonb DEFAULT '[]',conexoes jsonb DEFAULT '[]');
    CREATE TABLE fluxos_execucoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,fluxo_id uuid,atendimento_id uuid,pessoa_id uuid,no_atual text,variaveis jsonb DEFAULT '{}',status text,created_at timestamptz DEFAULT now(),updated_at timestamptz);
    CREATE TABLE cond_interfone_segredo(id int PRIMARY KEY,valor text);
    INSERT INTO cond_interfone_segredo VALUES(1,'${SEGREDO}');
    INSERT INTO empresas_instancias VALUES('${INST}','${EMP}','Site','chat',true,'${JSON.stringify(config)}','${"a".repeat(40)}');
    INSERT INTO kanban_nome(id,empresa_id) VALUES('${QUADRO}','${EMP}');
    INSERT INTO kanban_etapas VALUES('${ENCERRADO}','${QUADRO}',true);
    INSERT INTO fluxos_atendimento(id,empresa_id,nome,ativo) VALUES('${FLUXO}','${EMP}','Site',false),('${ALHEIO}','${id(20)}','De outra empresa',true);
    CREATE FUNCTION _fluxo_upd(p_tabela text,p_id uuid,p_dados jsonb) RETURNS void
    LANGUAGE plpgsql AS $$ DECLARE v_sets text; BEGIN
      SELECT string_agg(format('%I = (jsonb_populate_record(null::public.%I, $1)).%I',column_name,p_tabela,column_name),', ')
      INTO v_sets FROM information_schema.columns WHERE table_schema='public' AND table_name=p_tabela AND p_dados ? column_name AND column_name <> 'id';
      EXECUTE format('UPDATE public.%I SET %s WHERE id=$2',p_tabela,v_sets) USING p_dados,p_id;
    END $$;`);
  const sql = readFileSync("supabase/sql/conectcon-widget-fluxos.sql", "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const iniciar = async (sessao = SESSAO) =>
    (await db.query<{ a: string }>("SELECT widget_iniciar($1,$2,$3,$4) a", [INST, sessao, "Carlos", "(11) 99999-8888"])).rows[0]!.a;
  const receber = async (at: string, texto: string, sessao = SESSAO, segredo = SEGREDO) =>
    (await db.query<{ r: Ret }>("SELECT widget_fluxo_receber($1,$2,$3,$4) r", [segredo, sessao, at, texto])).rows[0]!.r;
  const conversa = async (at: string) =>
    (await db.query<{ modo_atendimento: string; kanban_nome_id: string | null }>("SELECT modo_atendimento,kanban_nome_id FROM atendimentos WHERE id=$1", [at])).rows[0]!;
  const total = async (at: string) => Number((await db.query<{ n: number }>("SELECT count(*)::int n FROM atendimentos_mensagem WHERE atendimento_id=$1", [at])).rows[0]!.n);
  return { db, iniciar, receber, conversa, total };
}
const COM_ROBO = { usar_fluxo: true, fluxo_id: FLUXO, titulo: "Fale conosco", kanban_id: QUADRO };

describe("chat do site com fluxo", () => {
  it("sem a triagem, a conversa segue direto para a equipe", async () => {
    const b = await banco({ titulo: "Fale conosco" });
    try {
      const at = await b.iniciar();
      expect(await b.conversa(at)).toEqual({ modo_atendimento: "Humano", kanban_nome_id: QUADRO });
      const r = await b.receber(at, "Olá");
      expect(r.fluxo).toBeNull();
      expect(r.token ?? null).toBeNull();
      expect(await b.total(at)).toBe(1);
    } finally { await b.db.close(); }
  }, 30000);

  it("com a triagem, nasce no robô sem departamento e a abertura sem texto inicia o fluxo", async () => {
    const b = await banco(COM_ROBO);
    try {
      const at = await b.iniciar();
      expect(await b.conversa(at)).toEqual({ modo_atendimento: "IA", kanban_nome_id: null });
      const r = await b.receber(at, "");
      expect(r.fluxo?.id).toBe(FLUXO);
      expect(r.execucao).toBeNull();
      expect(r.token).toBe("a".repeat(40));
      expect(r.nome).toBe("Carlos");
      expect(r.telefone).toBe("11999998888");
      expect(await b.total(at)).toBe(0);
      const pub = (await b.db.query<{ c: { config: Record<string, unknown> } }>("SELECT widget_config_publica($1) c", [INST])).rows[0]!.c.config;
      expect(pub).toEqual({ titulo: "Fale conosco", robo: true });
    } finally { await b.db.close(); }
  }, 30000);

  it("recusa segredo errado, sessão de outro visitante e fluxo de outra empresa", async () => {
    const b = await banco({ usar_fluxo: true, fluxo_id: ALHEIO });
    try {
      const at = await b.iniciar();
      await expect(b.receber(at, "oi", SESSAO, "errado")).rejects.toThrow(/Não autorizado/);
      await expect(b.receber(at, "oi", "x".repeat(40))).rejects.toThrow(/Conversa não encontrada/);
      expect((await b.receber(at, "oi")).fluxo).toBeNull();
      expect((await b.conversa(at)).modo_atendimento).toBe("Humano");
    } finally { await b.db.close(); }
  }, 30000);

  it("retoma a pergunta em aberto, para quando a equipe responde e volta com #menu", async () => {
    const b = await banco(COM_ROBO);
    try {
      const at = await b.iniciar();
      await b.db.query("INSERT INTO fluxos_execucoes(empresa_id,fluxo_id,atendimento_id,no_atual,status) VALUES($1,$2,$3,'menu','aguardando')", [EMP, FLUXO, at]);
      expect((await b.receber(at, "")).fluxo).toBeNull();
      const r = await b.receber(at, "2");
      expect(r.fluxo?.id).toBe(FLUXO);
      expect(r.execucao?.no_atual).toBe("menu");
      await b.db.query("UPDATE atendimentos SET modo_atendimento='Humano' WHERE id=$1", [at]);
      await b.db.query("INSERT INTO atendimentos_mensagem(atendimento_id,mensagem,usuario_id,remetente_tipo) VALUES($1,'Oi, sou a Ana',$2,'atendente')", [at, ATENDENTE]);
      expect((await b.receber(at, "obrigado")).fluxo).toBeNull();
      const volta = await b.receber(at, "#menu");
      expect(volta.fluxo?.id).toBe(FLUXO);
      expect(volta.execucao).toBeNull();
      expect((await b.conversa(at)).modo_atendimento).toBe("IA");
    } finally { await b.db.close(); }
  }, 30000);

  it("conversa encerrada não recebe mensagem e o visitante começa outra", async () => {
    const b = await banco(COM_ROBO);
    try {
      const at = await b.iniciar();
      await b.db.query("UPDATE atendimentos SET kanban_nome_id=$2,kanban_etapa_id=$3 WHERE id=$1", [at, QUADRO, ENCERRADO]);
      expect((await b.receber(at, "ainda aí?")).encerrada).toBe(true);
      expect(await b.total(at)).toBe(0);
      await expect(b.db.query("SELECT widget_enviar($1,$2,$3)", [SESSAO, at, "direto"])).rejects.toThrow(/Conversa encerrada/);
      expect(await b.total(at)).toBe(0);
      const st = async (sessao: string) => (await b.db.query<{ s: { encerrada: boolean } | null }>("SELECT widget_status($1,$2) s", [sessao, at])).rows[0]?.s ?? null;
      expect(await st(SESSAO)).toEqual({ encerrada: true });
      expect(await st("x".repeat(40))).toBeNull();
      const nova = await b.iniciar();
      expect(nova).not.toBe(at);
      expect((await b.conversa(nova)).modo_atendimento).toBe("IA");
    } finally { await b.db.close(); }
  }, 30000);

  it("freia mais de 20 mensagens por minuto", async () => {
    const b = await banco(COM_ROBO);
    try {
      const at = await b.iniciar();
      for (let i = 0; i < 10; i++) await b.receber(at, `m${i}`);
      for (let i = 0; i < 10; i++) await b.db.query("SELECT widget_enviar($1,$2,$3)", [SESSAO, at, `d${i}`]);
      expect((await b.receber(at, "mais uma")).limite).toBe(true);
      await expect(b.db.query("SELECT widget_enviar($1,$2,$3)", [SESSAO, at, "mais uma"])).rejects.toThrow(/Muitas mensagens/);
      expect(await b.total(at)).toBe(20);
    } finally { await b.db.close(); }
  }, 30000);

  it("triagem desligada no meio da conversa entrega à equipe", async () => {
    const b = await banco(COM_ROBO);
    try {
      const at = await b.iniciar();
      await b.db.query("INSERT INTO fluxos_execucoes(empresa_id,fluxo_id,atendimento_id,no_atual,status) VALUES($1,$2,$3,'menu','aguardando')", [EMP, FLUXO, at]);
      await b.db.query("UPDATE empresas_instancias SET widget_config = widget_config || '{\"usar_fluxo\":false}'");
      expect((await b.receber(at, "1")).fluxo).toBeNull();
      expect((await b.conversa(at)).modo_atendimento).toBe("Humano");
      expect((await b.db.query<{ status: string }>("SELECT status FROM fluxos_execucoes")).rows[0]?.status).toBe("transbordo");
    } finally { await b.db.close(); }
  }, 30000);

  it("mostra robô e equipe do lado da empresa e o visitante do lado dele", async () => {
    const b = await banco(COM_ROBO);
    try {
      const at = await b.iniciar();
      await b.receber(at, "Olá");
      await b.db.query("INSERT INTO atendimentos_mensagem(atendimento_id,mensagem,remetente_tipo,created_at) VALUES($1,'Escolha uma opção','ia',now()+interval '1 second')", [at]);
      await b.db.query("INSERT INTO atendimentos_mensagem(atendimento_id,mensagem,msg_interna,usuario_id,created_at) VALUES($1,'nota interna',true,$2,now()+interval '2 second')", [at, ATENDENTE]);
      const linhas = (await b.db.query<{ mensagem: string; from_me: boolean }>("SELECT mensagem,from_me FROM widget_mensagens($1,$2)", [SESSAO, at])).rows;
      expect(linhas).toEqual([{ mensagem: "Olá", from_me: false }, { mensagem: "Escolha uma opção", from_me: true }]);
      expect((await b.db.query("SELECT 1 FROM widget_mensagens($1,$2)", ["x".repeat(40), at])).rows).toHaveLength(0);
    } finally { await b.db.close(); }
  }, 30000);
});
