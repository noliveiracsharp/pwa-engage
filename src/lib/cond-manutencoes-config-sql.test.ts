import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { beforeAll, afterAll, it, expect } from "vitest";
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
const config = { antecedencia_dias: 0, horario: "08:30", exigir_justificativa: false, avisar_whatsapp: false, avisar_email: true };
async function login(n: number, master = false) { await db.query("SELECT set_config('test.uid',$1,false),set_config('test.master',$2,false)",[id(n),String(master)]); }
async function ler(n = 1) { return (await db.query<{ r: typeof config }>("SELECT cond_manutencoes_config_ler($1) r",[id(n)])).rows[0]?.r; }
beforeAll(async () => {
  await db.exec(await readFile(new URL("../test/fixtures/cond-gestao-schema.sql",import.meta.url),"utf8"));
  await db.exec("CREATE ROLE service_role");
  await db.exec(await readFile(new URL("../../supabase/sql/atendeai-condominios-gestao-unificada.sql",import.meta.url),"utf8"));
  const sql = await readFile(new URL("../../supabase/sql/atendeai-condominios-manutencoes-config.sql",import.meta.url),"utf8");
  await db.exec(sql); await db.exec(sql);
  await db.query("INSERT INTO empresas VALUES($1,null),($2,null)",[id(1),id(20)]);
  await db.query("INSERT INTO usuarios(id,nome,email) VALUES($1,'Síndico','qa@example.com'),($2,'Morador','m@example.com')",[id(2),id(3)]);
  await db.query("INSERT INTO cond_unidades(id,condominio_id) VALUES($1,$2)",[id(10),id(1)]);
  await db.query("INSERT INTO cond_unidades_vinculos(id,cond_unidade_id,usuario_id,funcao_condominio) VALUES($1,$2,$3,'sindico')",[id(30),id(10),id(2)]);
  await login(2);
},30000);
afterAll(() => db.close());
it("sem configuração retorna padrões sem criar registro",async () => {
  expect(await ler()).toEqual({ antecedencia_dias: 7, horario: "09:00", exigir_justificativa: true, avisar_whatsapp: true, avisar_email: true });
  expect((await db.query("SELECT condominio_id FROM cond_manutencoes_config")).rows).toHaveLength(0);
});
it("síndico salva e lê zero dias e canais independentemente",async () => {
  await db.exec("SET ROLE authenticated");
  await db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),config]);
  expect(await ler()).toEqual(config);
  await expect(db.query("SELECT condominio_id FROM cond_manutencoes_config")).rejects.toThrow(/permission denied/);
  await db.exec("RESET ROLE");
});
it("bloqueia valores inválidos sem modificar configuração",async () => {
  for (const patch of [{antecedencia_dias:366},{horario:"24:00"},{avisar_email:null},{exigir_justificativa:"true"}]) {
    await expect(db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),{...config,...patch}])).rejects.toThrow(/inválidas/);
  }
  expect(await ler()).toEqual(config);
});
it("síndico não lê nem escreve outro condomínio",async () => {
  await expect(ler(20)).rejects.toThrow(/Sem permissão/);
  await expect(db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(20),config])).rejects.toThrow(/Sem permissão/);
});
it("morador não lê nem salva configurações",async () => {
  await login(3); await expect(ler()).rejects.toThrow(/Sem permissão/);
  await expect(db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),config])).rejects.toThrow(/Sem permissão/);
});
it("Master configura outro condomínio sem alterar o primeiro",async () => {
  await login(2,true); await db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(20),{...config,antecedencia_dias:15}]);
  expect((await ler(20))?.antecedencia_dias).toBe(15); expect(await ler()).toEqual(config);
});
it("anon não executa RPC nem lê tabela",async () => {
  await db.exec("SET ROLE anon"); await expect(ler()).rejects.toThrow(/permission denied/);
  await expect(db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),config])).rejects.toThrow(/permission denied/);
  await expect(db.query("SELECT condominio_id FROM cond_manutencoes_config")).rejects.toThrow(/permission denied/);
  await db.exec("RESET ROLE");
});
it("regra de atraso é aplicada no banco quando exigida",async () => {
  await login(2); await db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),{...config,exigir_justificativa:true}]);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,condominio_id,status,data_prevista) VALUES($1,$2,$2,'agendada',now()-interval '2 days')",[id(50),id(1)]);
  await expect(db.query("SELECT cond_manutencao_concluir($1,$2)",[id(50),{tipo:'preventiva',observacoes:'Sem justificativa'}])).rejects.toThrow(/justificativa/);
  await db.query("SELECT cond_manutencao_concluir($1,$2)",[id(50),{tipo:'preventiva',observacoes:'[Atraso justificado em 13/12/2026]: Peça em falta'}]);
  expect((await db.query<{status:string}>("SELECT status FROM manutencao_os WHERE id=$1",[id(50)])).rows[0]?.status).toBe('concluida');
});
it("desativar exigência permite concluir atrasada sem justificativa",async () => {
  await db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),config]);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,condominio_id,status,data_prevista) VALUES($1,$2,$2,'agendada',now()-interval '2 days')",[id(51),id(1)]);
  await db.query("SELECT cond_manutencao_concluir($1,$2)",[id(51),{tipo:'corretiva'}]);
  expect((await db.query<{status:string}>("SELECT status FROM manutencao_os WHERE id=$1",[id(51)])).rows[0]?.status).toBe('concluida');
});
it("regra não muda manutenção do ERP",async () => {
  await db.query("INSERT INTO manutencao_os(id,empresa_id,status,data_prevista) VALUES($1,$2,'agendada',now()-interval '2 days')",[id(52),id(1)]);
  await db.query("UPDATE manutencao_os SET status='concluida' WHERE id=$1",[id(52)]);
  expect((await db.query<{status:string}>("SELECT status FROM manutencao_os WHERE id=$1",[id(52)])).rows[0]?.status).toBe('concluida');
});

it("administradora com leitura não pode salvar e não acessa outro condomínio",async () => {
  await db.query("INSERT INTO perfil VALUES($1,'Administrador')",[id(60)]);
  await db.query("INSERT INTO usuarios(id,nome,email,perfil_id,tipo_acesso) VALUES($1,'Admin QA','admin@example.com',$2,'backoffice')",[id(61),id(60)]);
  await db.query("INSERT INTO funcoes VALUES($1,'/condominios/manutencoes')",[id(62)]);
  await db.query("INSERT INTO menu VALUES($1,$2,true,false,true)",[id(60),id(62)]);await login(61);
  expect(await ler()).toEqual(config);
  await expect(db.query("SELECT cond_manutencoes_config_salvar($1,$2)",[id(1),config])).rejects.toThrow(/Sem permissão/);
  await expect(ler(20)).rejects.toThrow(/Sem permissão/);
});
