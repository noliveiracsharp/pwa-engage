import { pick, type Row } from "@/lib/row";
import { A } from "@/lib/atendimentos";

const RE_ENCERRADO = /encerr|finaliz|conclu|fechad/i;

/** Chamado na fila: humano (não IA), sem responsável e não encerrado. */
export function estaAguardando(a: Row): boolean {
  if (a["encerrado_em"] || pick(a, A.responsavel)) return false;
  if (String(pick(a, A.modo) ?? "").toUpperCase() === "IA") return false;
  return !RE_ENCERRADO.test(String(pick(a, A.status) ?? ""));
}

/** Uma notificação por entrada na fila, liberada quando o chamado sai dela. */
export function criarControleAvisosFila() {
  const avisados = new Set<string>();
  return {
    saiu(id: string) { avisados.delete(id); },
    reservar(id: string) {
      if (!id || avisados.has(id)) return false;
      if (avisados.size >= 1000) avisados.clear();
      avisados.add(id);
      return true;
    },
  };
}
