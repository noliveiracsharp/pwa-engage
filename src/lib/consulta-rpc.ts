/** Adapta a leitura tipada ao contrato de uma procedure, conservando o cliente e sua sessão.
 * O modelo existe apenas para inferência de tipos e nunca é chamado nem consulta tabelas. */
export function consultaPorProcedure<Q>(cliente: { rpc: (...args: any[]) => any }, tabela: string, _modelo: () => Q): Q {
  const ops: [PropertyKey, unknown[]][] = [];
  const executar = async () => {
    const select = ops.find(([m]) => m === 'select');
    const options = select?.[1][1] as { count?: string; head?: boolean } | undefined;
    let q = cliente.rpc(`fn_lista_${tabela}`, {}, options ?? {});
    for (const [m, a] of ops) q = q[m](...(m === 'select' ? a.slice(0,1) : a));
    const r = await q;
    if (r.error?.code === 'PGRST202' || r.error?.code === '42883') return { ...r, error: { ...r.error, message: 'Atualização de consultas pendente: execute conectcon-consultas-sdr-v2.sql no banco e recarregue a tela.' } };
    return r;
  };
  const proxy = new Proxy({}, { get(_, prop) {
    if (prop === 'then') return (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => executar().then(ok, falha);
    return (...args: unknown[]) => { ops.push([prop,args]); return proxy; };
  } });
  return proxy as Q;
}

/** Projeção nominal completa a partir das colunas confirmadas no banco, inclusive valores de triggers. */
export function projecaoColunas(colunas: string[] | undefined): string {
  if (!colunas?.length) throw new Error('Aguarde o carregamento dos campos antes de salvar. Se persistir, confira a instalação da consulta de colunas.');
  return [...new Set(colunas)].join(',');
}
