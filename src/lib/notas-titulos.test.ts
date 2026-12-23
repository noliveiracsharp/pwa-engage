import { describe,it,expect } from 'vitest';
import { notasDoTitulo,rotulosFiscaisAtuais } from './titulo-fiscal';
describe('notas da Oferta na grade de recebíveis', () => {
 it('mostra cancelada em vez do número antigo salvo e inclui notas diretas', () => {
  const titulo={id:'p4',nfse_numero:'596',nfe_numero:'55'};
  const notas=notasDoTitulo([
   {id:'n',tipo:'nfse',status:'cancelada',numero:'596',titulo_ids:['p4']},
   {id:'x',tipo:'nfse',numero:'900',titulo_id:'outro'},
   {id:'y',tipo:'nfe',numero:'55',status:'autorizada',titulo_id:'p4'},
  ],titulo);
  expect(notas.map(n=>n['id'])).toEqual(['n','y']);
  expect(rotulosFiscaisAtuais(titulo,notas)).toEqual(['NFS-e: 596 • Cancelada','NF-e: 55']);
 });
 it('preserva números manuais sem vínculo fiscal conhecido', () => {
  expect(rotulosFiscaisAtuais({nfse_numero:'12'},[])).toEqual(['NFS-e: 12']);
 });
});
