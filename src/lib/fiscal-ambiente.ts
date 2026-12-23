export type AmbienteFiscal = 'homologacao' | 'producao';

export function ambienteFiscal(valor: unknown): AmbienteFiscal | null {
  return valor === 'homologacao' || valor === 'producao' ? valor : null;
}

export function rotuloAmbienteFiscal(ambiente: AmbienteFiscal): string {
  return ambiente === 'producao' ? 'Produção — notas reais' : 'Homologação — notas de teste';
}

export function exigirAmbienteFiscal(valor: unknown): AmbienteFiscal {
  const ambiente = ambienteFiscal(valor);
  if (!ambiente) throw new Error('Não foi possível confirmar o ambiente fiscal. Atualize a indicação do ambiente antes de emitir.');
  return ambiente;
}