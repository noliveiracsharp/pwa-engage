import { useEffect } from "react";

/** Documentos e relatórios têm cores próprias de impressão: ali nenhuma linha é destacada. */
const SEM_DESTAQUE = ".dre-doc, .prop-doc, .orc-doc, [data-sem-destaque]";
const MARCA = "data-linha-ativa";

/**
 * Deixa em evidência a linha clicada (ou focada pelo teclado) de qualquer tabela do sistema.
 * A linha marcada no check é destacada só por CSS (src/styles.css). Não guarda estado de tela:
 * a marca some quando as linhas da tabela são trocadas (página, filtro, exclusão).
 */
export function DestaqueLinhas() {
  useEffect(() => {
    let observador: MutationObserver | null = null;
    let atual: Element | null = null;
    const limpar = () => { atual?.removeAttribute(MARCA); atual = null; observador?.disconnect(); observador = null; };
    const marcar = (e: Event) => {
      const alvo = e.target instanceof Element ? e.target : null;
      const linha = alvo?.closest("tbody > tr");
      if (!linha || linha === atual || linha.closest(SEM_DESTAQUE)) return;
      // Linha de "nenhum registro" ou de carregamento ocupa a tabela inteira e não é um registro.
      if (linha.children.length === 1 && linha.firstElementChild?.hasAttribute("colspan")) return;
      limpar();
      linha.setAttribute(MARCA, "");
      atual = linha;
      const corpo = linha.parentElement;
      if (corpo) {
        observador = new MutationObserver(limpar);
        observador.observe(corpo, { childList: true });
      }
    };
    document.addEventListener("click", marcar, true);
    document.addEventListener("focusin", marcar, true);
    return () => { document.removeEventListener("click", marcar, true); document.removeEventListener("focusin", marcar, true); limpar(); };
  }, []);
  return null;
}
