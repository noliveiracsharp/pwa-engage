import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const EMP = "00000000-0000-0000-0000-000000000001";
const PES = "00000000-0000-0000-0000-000000000002";
const INST = "00000000-0000-0000-0000-000000000003";
const ENCERRADO = "00000000-0000-0000-0000-000000000004";
const ABERTO = "00000000-0000-0000-0000-000000000005";
const ANTIGO = "00000000-0000-0000-0000-000000000006";
const TOKEN = "token-teste-avaliacao-123456789";
const FONE = "5511999999999";

it("avaliação: resposta citada vale com outro chamado aberto, número de menu é preservado e o Portal só avalia pendentes", async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE empresas(id uuid PRIMARY KEY);
    CREATE TABLE pessoas(id uuid PRIMARY KEY,empresa_id uuid,nome text,telefone text);
    CREATE TABLE empresas_instancias(id uuid PRIMARY KEY,empresa_id uuid,webhook_token text,tipo text,instance_id text,token text,nome text);
    CREATE TABLE kanban_etapas(id uuid PRIMARY KEY,kanban_nome_id uuid,is_default_encerrado boolean,descricao text,ordem integer);
    CREATE TABLE atendimentos(id uuid PRIMARY KEY,empresa_id uuid,pessoas_id uuid,instancia_id uuid,kanban_nome_id uuid,kanban_etapa_id uuid,
      protocolo text,status text,dt_ultimo_whatsapp timestamptz,encerrado_em timestamptz,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),nota integer);
    CREATE TABLE atendimentos_mensagem(id uuid DEFAULT gen_random_uuid(),atendimento_id uuid,mensagem text,tipo_midia text,remetente_tipo text,
      empresa_id uuid,instancia_id uuid,externo_id text,url_midia text,nome_arquivo text,msg_interna boolean,created_at timestamptz DEFAULT now());
    CREATE FUNCTION public.atendimento_esta_encerrado(a jsonb, e jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT nullif(a->>'encerrado_em','') IS NOT NULL OR coalesce((e->>'is_default_encerrado')::boolean,false) $$;
    INSERT INTO empresas VALUES('${EMP}');
    INSERT INTO pessoas VALUES('${PES}','${EMP}','Cliente','${FONE}');
    INSERT INTO empresas_instancias(id,empresa_id,webhook_token) VALUES('${INST}','${EMP}','${TOKEN}');
    INSERT INTO atendimentos(id,empresa_id,pessoas_id,instancia_id,protocolo,encerrado_em) VALUES
      ('${ENCERRADO}','${EMP}','${PES}','${INST}','#20261227-0004',now()),
      ('${ANTIGO}','${EMP}','${PES}','${INST}','#20261201-0001',now() - interval '10 days'),
      ('${ABERTO}','${EMP}','${PES}','${INST}','#20261227-0009',NULL);
  `);
  await db.exec(readFileSync("supabase/sql/atendeai-portal-cliente.sql", "utf8"));
  const sql = readFileSync("supabase/sql/conectcon-atendimentos-avaliacao.sql", "utf8");
  await db.exec(sql);
  await db.query("UPDATE empresas SET csat_msg_agradecimento=$1 WHERE id=$2", ["Obrigado pela avaliação!", EMP]);
  await db.exec(sql);
  expect((await db.query<{ mensagem: string }>("SELECT csat_msg_agradecimento AS mensagem FROM empresas WHERE id=$1", [EMP])).rows[0]?.mensagem).toBe("Obrigado pela avaliação!");
  await db.query("INSERT INTO atendimentos_mensagem(atendimento_id,mensagem,remetente_tipo,empresa_id,message_id_zapi) VALUES($1,'O seu atendimento foi encerrado. Sua avaliação é muito importante.','atendente',$2,'ZAP-PESQUISA-ANTIGA')", [ANTIGO, EMP]);

  const avaliar = async (nota: number, texto: string, externo: string | null, ref: string | null, explicita: boolean) =>
    (await db.query<{ r: { avaliado: boolean; atendimento_id?: string; mensagem?: string; duplicada?: boolean } }>(
      "SELECT csat_webhook_avaliar_v2($1,$2,$3,$4,$5,$6,$7) r", [TOKEN, FONE, nota, texto, externo, ref, explicita])).rows[0]!.r;
  const nota = async (id: string) => (await db.query<{ nota: number | null }>("SELECT nota FROM atendimentos WHERE id=$1", [id])).rows[0]!.nota;

  // Número solto com chamado aberto: pode ser opção de menu do robô, não é avaliação.
  expect((await avaliar(1, "1", null, null, false)).avaliado).toBe(false);
  expect(await nota(ENCERRADO)).toBeNull();

  // Citando a mensagem da pesquisa: grava naquele protocolo, mesmo com outro aberto e fora das 48 h.
  const citada = await avaliar(4, "4 ⭐⭐⭐⭐ Muito bom", "ext-1", "ZAP-PESQUISA-ANTIGA", true);
  expect(citada).toMatchObject({ avaliado: true, atendimento_id: ANTIGO, mensagem: "Obrigado pela avaliação!" });
  expect(await nota(ANTIGO)).toBe(4);
  expect(await nota(ENCERRADO)).toBeNull();

  // Mesma mensagem do WhatsApp recebida de novo não duplica.
  expect((await avaliar(4, "4 ⭐⭐⭐⭐ Muito bom", "ext-1", "ZAP-PESQUISA-ANTIGA", true)).duplicada).toBe(true);

  // Estrelas sem citação: vai para o último encerrado, mesmo com chamado aberto; a resposta fica no histórico com o agradecimento.
  await db.query("UPDATE empresas SET csat_msg_agradecimento=NULL WHERE id=$1", [EMP]);
  const estrelas = await avaliar(5, "5 ⭐⭐⭐⭐⭐ Excelente", "ext-2", null, true);
  expect(estrelas).toMatchObject({ avaliado: true, atendimento_id: ENCERRADO, mensagem: expect.stringContaining("Registramos sua nota com sucesso") });
  expect(await nota(ENCERRADO)).toBe(5);
  const msgs = await db.query<{ remetente_tipo: string }>("SELECT remetente_tipo FROM atendimentos_mensagem WHERE atendimento_id=$1 ORDER BY created_at, remetente_tipo", [ENCERRADO]);
  expect(msgs.rows.map((m) => m.remetente_tipo).sort()).toEqual(["cliente", "robo"]);
  expect(await nota(ABERTO)).toBeNull();

  // Portal: lista os encerrados e só aceita avaliar o que está pendente.
  await db.query("UPDATE atendimentos SET nota=NULL WHERE id=$1", [ANTIGO]);
  const lista = (await db.query<{ r: { id: string; nota: number | null }[] }>("SELECT portal_avaliacoes($1) r", ["11999999999"])).rows[0]!.r;
  expect(lista.map((a) => a.id)).toEqual([ENCERRADO, ANTIGO]);
  const portal = async (id: string, n: number, fone = "(11) 99999-9999") =>
    (await db.query<{ r: { ok: boolean; motivo?: string; nota: number } }>("SELECT portal_avaliar($1,$2,$3) r", [fone, id, n])).rows[0]!.r;
  expect(await portal(ANTIGO, 3)).toEqual({ ok: true, nota: 3 });
  expect(await nota(ANTIGO)).toBe(3);
  expect(await portal(ANTIGO, 1)).toMatchObject({ ok: false, motivo: "ja_avaliado", nota: 3 });
  expect(await nota(ANTIGO)).toBe(3);
  await expect(portal(ABERTO, 5)).rejects.toThrow(/em andamento/);
  await expect(portal(ENCERRADO, 5, "11888888888")).rejects.toThrow(/não encontrado/);
  await expect(portal(ENCERRADO, 9)).rejects.toThrow(/1 a 5/);
  expect(await nota(ENCERRADO)).toBe(5);
  await db.close();
}, 30000);
