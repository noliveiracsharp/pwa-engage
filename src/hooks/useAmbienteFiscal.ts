import { useQuery } from '@tanstack/react-query';
import { tabelaLeitura } from '@/lib/procedures-lista';
import { ambienteFiscal, exigirAmbienteFiscal } from '@/lib/fiscal-ambiente';

export async function consultarAmbienteFiscal(empresaId: string) {
  const { data, error } = await tabelaLeitura('cobranca_regua')
    .select('empresa_id,fiscal_ambiente').eq('empresa_id', empresaId).maybeSingle();
  if (error) throw new Error('Não foi possível consultar o ambiente fiscal da empresa. Atualize e confira Empresas → Fiscal.');
  return exigirAmbienteFiscal(data?.fiscal_ambiente);
}

export function useAmbienteFiscal(empresaId: string | null | undefined, enabled = true) {
  const query = useQuery({
    queryKey: ['fiscal-ambiente', empresaId],
    enabled: !!empresaId && enabled,
    retry: false,
    staleTime: 0,
    queryFn: () => consultarAmbienteFiscal(empresaId!),
  });
  return {
    ambiente: query.isError ? null : ambienteFiscal(query.data),
    carregando: query.isFetching,
    erro: query.error,
    atualizar: query.refetch,
    confirmar: async () => {
      const resultado = await query.refetch();
      if (resultado.error) throw resultado.error;
      return exigirAmbienteFiscal(resultado.data);
    },
  };
}