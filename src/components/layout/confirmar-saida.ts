import { confirmar } from "./DialogoGlobal";
import { tr } from "@/lib/i18n";

/** Only voluntary logout is confirmed; never unsubscribe the device here. */
export async function confirmarSaida(executar: () => Promise<void>): Promise<void> {
  const aceitou = await confirmar({
    title: tr("saida.titulo"),
    description: tr("saida.descricao"),
    confirmText: tr("acao.sair"),
    cancelText: tr("acao.cancelar"),
  });
  if (aceitou) await executar();
}