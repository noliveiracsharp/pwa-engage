import { describe, expect, it } from 'vitest';
import { notasDoTitulo } from './notas-titulo';
const titulo = { tipo: 'receber', parceiro_id: 'cliente', descricao: 'Mensalidade', valor: 599 };
describe('Notas a partir do Contas a Receber', () => {
  it('emite serviço sem Oferta mantendo o valor original', () => {
    expect(notasDoTitulo(titulo, [], new Map(), 'nfse')).toEqual([{ tipo: 'nfse', parceiro_id: 'cliente', valor: 599, itens: [{item_id: null, descricao: 'Mensalidade', quantidade: 1, valor_unitario: 599, total: 599, ncm: undefined, cfop: undefined, lc116: undefined}] }]);
  });
  it('permite produto sem Oferta por escolha explícita', () => { expect(notasDoTitulo(titulo, [], new Map(), 'nfe')[0]?.tipo).toBe('nfe'); });
  it('separa produtos e serviços do mesmo título sem duplicar o total', () => {
    const notas = notasDoTitulo(titulo, [{item_id:'p',descricao:'Produto',quantidade:2,valor:200,natureza:'produto'}, {descricao:'Serviço',valor:399,natureza:'servico'}], new Map(), 'nfse');
    expect(notas.map(n=>[n.tipo,n.valor])).toEqual([['nfe',200],['nfse',399]]);
    expect(notas.reduce((s,n)=>s+n.valor,0)).toBe(599);
  });
  it('usa o rateio da parcela, não o preço integral da Oferta', () => { expect(notasDoTitulo({...titulo,valor:100}, [{descricao:'Câmera',quantidade:2,valor:100,natureza:'produto'}], new Map(), 'nfse')[0]?.itens[0]?.valor_unitario).toBe(50); });
  it('bloqueia rateio inconsistente', () => { expect(()=>notasDoTitulo(titulo,[{valor:600}],new Map(),'nfse')).toThrow('não fecham'); });
  it('não emite nota de conta a pagar', () => { expect(()=>notasDoTitulo({...titulo,tipo:'pagar'},[],new Map(),'nfse')).toThrow('a receber'); });
});

describe("identificação completa na nota do título", () => {
  it("leva o código do cadastro sem substituir a descrição nem o valor da parcela", () => {
    const cat = new Map([["p", { codigo: "P00057", descricao: "Catraca", natureza: "produto" }]]);
    const item = notasDoTitulo({...titulo, valor: 100}, [{item_id: "p", descricao: "Instalar na portaria", quantidade: 2, valor: 100}], cat, "nfse")[0]!.itens[0]!;
    expect(item.codigo_produto).toBe("P00057");
    expect(item.descricao).toBe("Catraca — Instalar na portaria");
    expect(item.total).toBe(100);
  });
  it("complementa o nome de catálogo com a descrição salva do rateio", () => {
    const cat = new Map([["p", { descricao: "Catraca", marca: "Alianza", modelo: "PT ALZ", natureza: "produto" }]]);
    const nota = notasDoTitulo({...titulo, valor: 100}, [{item_id: "p", descricao: "Instalar na portaria", quantidade: 2, valor: 100}], cat, "nfse")[0]!;
    expect(nota.itens[0]?.descricao).toBe("Catraca Alianza PT ALZ — Instalar na portaria");
    expect(nota.itens[0]?.valor_unitario).toBe(50);
  });
});
