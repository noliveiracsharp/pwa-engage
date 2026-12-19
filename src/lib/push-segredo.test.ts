import {it,expect,vi,afterEach} from 'vitest';
vi.mock('@/integrations/supabase/client',()=>({SUPABASE_PUBLISHABLE_KEY:'public-test',SUPABASE_URL:'https://example.test'}));
import {segredoServidor,enviarPushPendentes} from './push-envio.server';
afterEach(()=>vi.unstubAllEnvs());
it('ausência de chave não usa padrão nem tenta drenar a fila',async()=>{vi.stubEnv('INTERFONE_WHATS_SEGREDO',undefined);expect(segredoServidor()).toBeNull();expect(await enviarPushPendentes()).toEqual({enviados:0,erro:'não configurado'});});
it('quando configurada usa somente o valor privado do ambiente',()=>{vi.stubEnv('INTERFONE_WHATS_SEGREDO','fixture-apenas-teste');expect(segredoServidor()).toBe('fixture-apenas-teste');});
