import { it, expect } from "vitest";
import { unificarDiretoria } from "./cond-diretoria";
import { canaisAviso, processarAvisosManutencao } from "./cond-manutencoes";
it("preserva diferentes síndicos e unidades da mesma pessoa",()=>{
 const r=unificarDiretoria([{id:'1',usuario_id:'a',cond_unidade_id:'101',funcao:'sindico'},{id:'2',usuario_id:'a',cond_unidade_id:'102',funcao:'sindico'},{id:'3',usuario_id:'b',cond_unidade_id:'103',funcao:'sindico'}]);expect(r).toHaveLength(3);
});
it("combina referência com vínculo e completa contato ausente",()=>{
 const r=unificarDiretoria([{id:'u1',origem:'unidade',usuario_id:'a',cond_unidade_id:'101',funcao:'sindico',vinculo_id:'1'},{id:'s1',origem:'sindicatura',usuario_id:'a',cond_unidade_id:'101',funcao:'sindico',email:'qa@example.com'}]);expect(r).toHaveLength(1);expect(r[0]?.['mandato']).toBe(true);expect(r[0]?.['vinculo_id']).toBe('1');expect(r[0]?.['email']).toBe('qa@example.com');
});
it("WhatsApp com e sem DDI e e-mails repetidos resultam em um envio por canal",()=>{
 const r=canaisAviso([{nome:'A',cargo:'sindico_morador',celular:'(11) 98888-7777',email:' QA@Example.com '},{nome:'A',cargo:'sindico_morador',celular:'+55 11 98888-7777',email:'qa@example.com'}],'2026-12-13');expect(r).toHaveLength(2);expect(r[0]?.destino).toBe('5511988887777');
});
it("responsável só com e-mail recebe aviso sem exigir celular",()=>expect(canaisAviso([{cargo:'subsindico',email:'qa@example.com'}],'2026-12-13')).toEqual([{nome:'',canal:'email',destino:'qa@example.com'}]));
it("não avisa colaboradores comuns, inativos ou fora de vigência",()=>{
 expect(canaisAviso([{cargo:'zelador',email:'qa@example.com'},{cargo:'gerente',status:false,email:'qa@example.com'},{cargo:'subsindico',fim:'2026-01-01',email:'qa@example.com'},{cargo:'sindico_morador',inicio:'2027-01-01',email:'qa@example.com'}],'2026-12-13')).toEqual([]);
});
it("falha de WhatsApp não interrompe e-mail nem outros gestores e não repete",async()=>{
 const r=await processarAvisosManutencao([{nome:'A',canal:'whatsapp',destino:'5511988887777'},{nome:'A',canal:'email',destino:'qa@example.com'},{nome:'B',canal:'email',destino:'qb@example.com'}],async(d)=>{if(d.canal==='whatsapp') throw new Error('Offline');return null;});expect(r).toMatchObject({whatsapp:0,email:2,falhas:1});expect(r.detalhes).toHaveLength(1);
});
