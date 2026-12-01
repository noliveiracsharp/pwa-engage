import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../../supabase/external/cobranca-regua-v19.ts",import.meta.url),"utf8");
const section = source.slice(source.indexOf("async function enviarCobrancaManual"),source.indexOf("Deno.serve"));
const javascript = ts.transpileModule(section,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function setup(canal: string, providerOk = true, repeated = false) {
  const uc = {rpc:vi.fn().mockResolvedValue({data:{assumido:!repeated,envio:{token:"claim",status:"enviado"}},error:null})};
  const admin = {rpc:vi.fn().mockImplementation(async (name: string)=>({error:null,data:name.endsWith("contexto")?{
    envio:{canal,destino:canal==='email'?'billing@example.test':'5511999998888'},titulo:{descricao:'teste',valor:2.8,vencimento:'2026-12-01',pix_copia_cola:'pix',linha_digitavel:'123'},empresa:{nome:'Empresa'},cliente:{nome:'Cliente'},regua:{},instancia:{instance_id:'test-instance',token:'test-token'}
  }:null}))};
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({messageId:"msg-123"}),{status:providerOk?200:503}));
  const email = vi.fn().mockResolvedValue(undefined);
  const build = new Function('createClient','Deno','URL_BASE','admin','json','BRL','DATA','aviso','diasDoVenc','agoraSP','FN','preencher','MODELO_WPP','MODELO_ASSUNTO','fetch','enviarEmail','htmlEmail', `${javascript};return enviarCobrancaManual;`);
  const send = build(()=>uc,{env:{get:()=>"public-test-key"}},"https://example.test",admin,(body:unknown,status=200)=>new Response(JSON.stringify(body),{status}),(v:unknown)=>String(v),(v:unknown)=>String(v),()=>"aviso",()=>0,()=>({hoje:"2026-12-01"}),"https://example.test/billing",(m:string)=>m,'mensagem','assunto',fetch,email,()=>'<html>layout oficial</html>') as (req:Request,body:Record<string,unknown>)=>Promise<Response>;
  return {send,admin,fetch,email};
}
const request=()=>new Request('https://example.test',{headers:{Authorization:'Bearer test-user-session'}});
describe('motor externo de cobrança manual',()=>{
  it('envia WhatsApp via API e confirma com ID do provedor',async()=>{
    const s=setup('whatsapp'); const r=await s.send(request(),{canal:'whatsapp'});
    expect(r.status).toBe(200); expect(s.fetch).toHaveBeenCalledOnce();
    expect(s.admin.rpc).toHaveBeenCalledWith('cobranca_envio_manual_finalizar',{p_token:'claim',p_status:'enviado',p_provider_id:'msg-123',p_erro:null});
  });
  it('envia e-mail pelo motor existente e canal financeiro escolhido',async()=>{
    const s=setup('email'); const r=await s.send(request(),{canal:'email',canal_id:'chosen-channel'});
    expect(r.status).toBe(200); expect(s.fetch).not.toHaveBeenCalled();
    expect(s.email).toHaveBeenCalledWith({}, {}, 'billing@example.test','assunto','<html>layout oficial</html>','chosen-channel');
  });
  it('recusa do WhatsApp não marca cobrança como enviada',async()=>{
    const s=setup('whatsapp',false); const r=await s.send(request(),{canal:'whatsapp'});
    expect(r.status).toBe(502);
    expect(s.admin.rpc).toHaveBeenCalledWith('cobranca_envio_manual_finalizar',expect.objectContaining({p_status:'falhou'}));
  });
  it('timeout fica incerto e não tenta enviar novamente',async()=>{
    const s=setup('whatsapp'); s.fetch.mockRejectedValueOnce(new Error('timeout'));
    const r=await s.send(request(),{canal:'whatsapp'}); expect(r.status).toBe(502);
    expect(s.admin.rpc).toHaveBeenCalledWith('cobranca_envio_manual_finalizar',expect.objectContaining({p_status:'incerto'}));
    expect(s.fetch).toHaveBeenCalledOnce();
  });
  it('pedido já confirmado não chama provedor novamente',async()=>{
    const s=setup('whatsapp',true,true); const r=await s.send(request(),{canal:'whatsapp'});
    expect(r.status).toBe(200); expect(s.fetch).not.toHaveBeenCalled(); expect(s.email).not.toHaveBeenCalled();
  });
  it('sem login não consulta nem envia',async()=>{
    const s=setup('whatsapp'); const r=await s.send(new Request('https://example.test'),{});
    expect(r.status).toBe(401); expect(s.admin.rpc).not.toHaveBeenCalled(); expect(s.fetch).not.toHaveBeenCalled();
  });
});
