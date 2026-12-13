import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { beforeAll, afterAll, it, expect, describe } from "vitest";
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
async function login(n: number, master = false) { await db.query("SELECT set_config('test.uid',$1,false),set_config('test.master',$2,false)",[id(n),String(master)]); }
async function value(sql: string,args: unknown[] = []) { return (await db.query<{ value: unknown }>(sql,args)).rows[0]?.value; }
const mandato = { modalidade: "morador", usuario_id: id(3),cond_unidade_id: id(11),sindico_nome: "Síndico B",inicio: "2020-01-01",fim: "2099-01-01" };
describe("Gestão condominial no PostgreSQL",()=>{
 beforeAll(async()=>{
  await db.exec(await readFile(new URL("../test/fixtures/cond-gestao-schema.sql",import.meta.url),"utf8"));
  const sql=await readFile(new URL("../../supabase/sql/atendeai-condominios-gestao-unificada.sql",import.meta.url),"utf8");
  await db.exec(sql); await db.exec(sql);
  await db.query("INSERT INTO empresas VALUES($1,null),($2,null)",[id(1),id(20)]);
  for(const [n,name] of [[2,"Síndico A"],[3,"Síndico B"],[4,"Morador"],[5,"Gestor outro condomínio"]]) await db.query("INSERT INTO usuarios(id,nome,email,celular) VALUES($1,$2,$3,'11988887777')",[id(Number(n)),name,`qa${n}@example.com`]);
  for(const [n,c] of [[10,1],[11,1],[12,1],[21,20]]) await db.query("INSERT INTO cond_unidades(id,condominio_id,numero) VALUES($1,$2,$3)",[id(Number(n)),id(Number(c)),String(n)]);
  for(const [n,un,u,fun] of [[30,10,2,"sindico"],[31,11,3,"sindico"],[32,12,4,"condomino"],[33,21,5,"sindico"]]) await db.query("INSERT INTO cond_unidades_vinculos(id,cond_unidade_id,usuario_id,funcao_condominio) VALUES($1,$2,$3,$4)",[id(Number(n)),id(Number(un)),id(Number(u)),fun]);
 },30000);
 afterAll(()=>db.close());
 it("script reaplicável mantém dois síndicos ao salvar mandato",async()=>{
  await login(2); await db.query("SELECT cond_sindicatura_salvar_mandato($1,$2)",[id(1),mandato]);
  expect(await value("SELECT count(*)::int AS value FROM cond_unidades_vinculos WHERE funcao_condominio='sindico' AND cond_unidade_id IN ($1,$2)",[id(10),id(11)])).toBe(2);
 });
 it("lista inclui todas as unidades e a referência sem outros condomínios",async()=>{
  const rows=await db.query<{ r: Record<string,unknown> }>("SELECT cond_diretoria_listar($1) r",[id(1)]);
  expect(rows.rows.filter(x=>x.r['origem']==='unidade')).toHaveLength(2);
  expect(rows.rows.some(x=>x.r['nome']==='Gestor outro condomínio')).toBe(false);
 });
 it("não permite escolher pessoa/unidade de outro condomínio",async()=>{
  await expect(db.query("SELECT cond_sindicatura_salvar_mandato($1,$2)",[id(1),{...mandato,usuario_id:id(5),cond_unidade_id:id(21)}])).rejects.toThrow(/morador ativo/);
 });
 it("mandato inválido não modifica cargos nem referência",async()=>{
  await expect(db.query("SELECT cond_sindicatura_salvar_mandato($1,$2)",[id(1),{...mandato,usuario_id:id(2),cond_unidade_id:id(10),fim:'2019-01-01'}])).rejects.toThrow();
  expect(await value("SELECT usuario_id AS value FROM cond_sindicatura WHERE condominio_id=$1",[id(1)])).toBe(id(3));
 });
 it("responsável financeiro é salvo no vínculo alvo, sem virar síndico",async()=>{
  const r=await value("SELECT cond_vinculo_permissao_salvar($1,'is_responsavel_financeiro',true) AS value",[id(32)]) as Record<string,unknown>;
  expect(r['is_responsavel_financeiro']).toBe(true); expect(r['funcao_condominio']).toBe('condomino');
  expect(await value("SELECT is_responsavel_financeiro AS value FROM cond_unidades_vinculos WHERE id=$1",[id(30)])).toBe(false);
 });
 it("impede alterar condomínio ou cargo pelo endpoint de permissões",async()=>{
  await expect(db.query("SELECT cond_vinculo_permissao_salvar($1,'funcao_condominio',true)",[id(32)])).rejects.toThrow(/inválida/);
 });
 it("morador comum não lê contatos privados nem edita permissões",async()=>{
  await login(4); await db.exec("SET ROLE authenticated");
  await expect(db.query("SELECT cond_diretoria_listar($1)",[id(1)])).rejects.toThrow(/Sem permissão/);
  await expect(db.query("SELECT cond_vinculo_permissao_salvar($1,'is_responsavel_financeiro',false)",[id(32)])).rejects.toThrow(/Sem permissão/);
  await db.exec("RESET ROLE");
 });
 it("síndico não pode alterar vínculo de outro condomínio",async()=>{
  await login(2); await expect(db.query("SELECT cond_vinculo_permissao_salvar($1,'is_responsavel_financeiro',true)",[id(33)])).rejects.toThrow(/Sem permissão/);
 });
 it("indicação adicional preserva os demais síndicos",async()=>{
  await db.query("SELECT cond_diretoria_indicar($1,$2,'sindico')",[id(12),id(4)]);
  expect(await value("SELECT count(*)::int AS value FROM cond_unidades_vinculos WHERE funcao_condominio='sindico'")).toBe(4);
 });
 it("não retira silenciosamente o síndico do mandato de referência",async()=>{
  await expect(db.query("SELECT cond_diretoria_indicar($1,$2,'condomino')",[id(11),id(3)])).rejects.toThrow(/primeiro o mandato/);
 });
 it("editor da pessoa também preserva função da referência",async()=>{
  await expect(db.query("UPDATE cond_unidades_vinculos SET funcao_condominio='condomino' WHERE id=$1",[id(31)])).rejects.toThrow(/primeiro o mandato/);
 });
 it("síndico arquivado ou bloqueado não concede gestão",async()=>{
  await db.query("UPDATE cond_unidades_vinculos SET arquivado=true WHERE id=$1",[id(33)]);await login(5);
  expect(await value("SELECT cond_gestao_autoriza($1,'/condominios/equipe','update') AS value",[id(20)])).toBe(false);
  await db.query("UPDATE cond_unidades_vinculos SET arquivado=false,status_conexao='bloqueado' WHERE id=$1",[id(33)]);
  expect(await value("SELECT cond_gestao_autoriza($1,'/condominios/equipe','update') AS value",[id(20)])).toBe(false);
 });
 it("administradora precisa de permissão específica e escopo",async()=>{
  await db.query("INSERT INTO perfil VALUES($1,'Administrador')",[id(60)]);
  await db.query("INSERT INTO usuarios(id,nome,email,perfil_id,tipo_acesso) VALUES($1,'Admin QA','adminqa@example.com',$2,'backoffice')",[id(61),id(60)]);
  await db.query("INSERT INTO funcoes VALUES($1,'/condominios/equipe')",[id(62)]);
  await db.query("INSERT INTO menu VALUES($1,$2,true,false,true)",[id(60),id(62)]);await login(61);
  expect(await value("SELECT cond_gestao_autoriza($1,'/condominios/equipe','read') AS value",[id(1)])).toBe(true);
  expect(await value("SELECT cond_gestao_autoriza($1,'/condominios/equipe','update') AS value",[id(1)])).toBe(false);
  expect(await value("SELECT cond_gestao_autoriza($1,'/condominios/equipe','read') AS value",[id(20)])).toBe(false);await login(2);
 });
 it("anon não pode executar as novas procedures",async()=>{
  await db.exec("SET ROLE anon");await expect(db.query("SELECT cond_diretoria_listar($1)",[id(1)])).rejects.toThrow(/permission denied/);await db.exec("RESET ROLE");
 });
 it("conclusão aceita só a primeira tentativa, sem enviar duas vezes",async()=>{
  await login(2); await db.query("INSERT INTO manutencao_os(id,empresa_id,condominio_id,status) VALUES($1,$2,$2,'em_execucao')",[id(50),id(1)]);
  const payload={tipo:'preventiva',prioridade:'normal',descricao:'Gerador',checklist:[],data_prevista:'2026-12-13T09:00:00Z'};
  expect((await value("SELECT cond_manutencao_concluir($1,$2) AS value",[id(50),payload]) as Record<string,unknown>)['status']).toBe('concluida');
  await expect(db.query("SELECT cond_manutencao_concluir($1,$2)",[id(50),payload])).rejects.toThrow(/já foi concluída/);
 });
 it("conclusão preserva isolamento com Master e ERP separado",async()=>{
  await db.query("INSERT INTO manutencao_os(id,empresa_id,condominio_id,status) VALUES($1,$2,$3,'em_execucao')",[id(51),id(20),id(20)]);
  await expect(db.query("SELECT cond_manutencao_concluir($1,'{}')",[id(51)])).rejects.toThrow(/Sem permissão/);
  await login(2,true); expect(await value("SELECT cond_gestao_autoriza($1,'/condominios/equipe','update') AS value",[id(20)])).toBe(true);
 });
});
