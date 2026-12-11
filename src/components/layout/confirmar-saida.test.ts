import { describe, expect, it, vi } from "vitest";

vi.mock("./DialogoGlobal", () => ({ confirmar: vi.fn() }));
import { confirmar } from "./DialogoGlobal";
import { confirmarSaida } from "./confirmar-saida";

describe("Saída voluntária", () => {
  it("cancelar preserva a sessão e não executa limpeza ou saída", async () => {
    vi.mocked(confirmar).mockResolvedValueOnce(false);
    const executar = vi.fn();
    await confirmarSaida(executar);
    expect(executar).not.toHaveBeenCalled();
  });

  it("aguarda confirmação antes de sair e executa uma vez", async () => {
    let responder!: (ok: boolean) => void;
    vi.mocked(confirmar).mockReturnValueOnce(new Promise((resolve) => { responder = resolve; }));
    const executar = vi.fn().mockResolvedValue(undefined);
    const pendente = confirmarSaida(executar);
    expect(executar).not.toHaveBeenCalled();
    responder(true);
    await pendente;
    expect(executar).toHaveBeenCalledTimes(1);
  });
});