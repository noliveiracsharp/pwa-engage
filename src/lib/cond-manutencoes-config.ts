/** Defaults preserve legacy behavior; new plans capture a snapshot, never rewrite old schedules. */
export type ConfigManutencoes = {
  antecedencia_dias: number; horario: string; exigir_justificativa: boolean; avisar_whatsapp: boolean; avisar_email: boolean;
};
export const CONFIG_MANUTENCOES: ConfigManutencoes = {
  antecedencia_dias: 7, horario: "09:00", exigir_justificativa: true, avisar_whatsapp: true, avisar_email: true,
};
export function validarConfigManutencoes(c: ConfigManutencoes): string | null {
  if (!Number.isInteger(c.antecedencia_dias) || c.antecedencia_dias < 0 || c.antecedencia_dias > 365) return "Informe antecedência de 0 a 365 dias.";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.horario)) return "Informe um horário válido.";
  return null;
}
/** Short notice is not a repair diagnosis: guide, never convert a preventive automatically. */
export function planoComPoucaAntecedencia(data: string, hoje: string, dias: number): boolean {
  const previsto = Date.parse(`${data.slice(0,10)}T00:00:00Z`), atual = Date.parse(`${hoje.slice(0,10)}T00:00:00Z`);
  return Number.isFinite(previsto) && Number.isFinite(atual) && (previsto <= atual || previsto - atual <= dias * 86400000);
}
export function canalManutencaoHabilitado(c: ConfigManutencoes, canal: "whatsapp" | "email") {
  return canal === "whatsapp" ? c.avisar_whatsapp : c.avisar_email;
}
