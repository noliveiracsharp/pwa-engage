import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Executa o corpo real do motor sem inicializar cliente, usar chaves ou transmitir notas.
const motor = readFileSync(new URL('../../supabase/external/notas-fiscais.ts', import.meta.url), 'utf8');
const inicio = motor.indexOf('function corpoNfe(');
const corpo = motor.slice(inicio, motor.indexOf('Deno.serve(', inicio));
const js = ts.transpileModule(corpo, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const gerar = new Function('so', 'endereco', `${js}; return corpoNfe;`)(
  (v: unknown) => String(v ?? '').replace(/\D/g, ''), () => ({})
) as (n: Record<string, unknown>, emp: Record<string, unknown>, p: Record<string, unknown>, nc: Record<string, unknown>) => {consumidor_final: number; indicador_inscricao_estadual_destinatario: number; items: {codigo_produto: string; descricao: string; numero_item: number}[]};
describe('código do produto no envio real do motor', () => {
  it('usa código cadastral no campo próprio sem prefixar a descrição', () => {
    const n = gerar({itens:[{item_id:'uuid-interno',codigo_produto:'P00057',descricao:'Catraca Alianza PT ALZ',quantidade:2,valor_unitario:18700.82,total:37401.64}]}, {}, {}, {});
    expect(n.items[0]).toMatchObject({codigo_produto:'P00057',descricao:'Catraca Alianza PT ALZ',numero_item:1});
  });
  it('mantém a compatibilidade com rascunhos antigos sem código', () => {
    const n = gerar({itens:[{item_id:'uuid-interno',codigo_produto:'  ',descricao:'Catraca'},{descricao:'Avulso'}]}, {}, {}, {});
    expect(n.items.map(i=>i.codigo_produto)).toEqual(['uuid-interno','2']);
  });
});
describe('consumidor final no motor real', () => {
  it.each(['12345678901', '12345678000199'])('marca CPF/CNPJ %s sem IE como consumidor final', documento => {
    const nota = gerar({itens:[]}, {}, {documento}, {});
    expect(nota.consumidor_final).toBe(1);
    expect(nota.indicador_inscricao_estadual_destinatario).toBe(9);
  });
  it('preserva o contribuinte CNPJ com IE', () => {
    const nota = gerar({itens:[]}, {}, {documento:'12345678000199',inscricao_estadual:'123456789'}, {});
    expect(nota.consumidor_final).toBe(0);
    expect(nota.indicador_inscricao_estadual_destinatario).toBe(1);
  });
});
