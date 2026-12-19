/**
 * Arrastar com o dedo. O arrastar e soltar das telas usa os eventos nativos do navegador
 * (dragstart/dragover/drop), que o toque não dispara de forma confiável. Aqui o toque longo
 * sobre um item arrastável repete esses mesmos eventos, então cada tela continua com uma
 * única regra de "soltar" — a do mouse. Vale só dentro de áreas marcadas com data-arrastar-toque.
 */
export const ESPERA_TOQUE_MS = 350;
export const FOLGA_TOQUE_PX = 10;
export const BORDA_ROLAGEM_PX = 64;
const VELOCIDADE_MAX = 18;

/** Pixels por quadro para rolar quando o dedo chega perto da borda (negativo = voltar). */
export function velocidadeBorda(pos: number, tamanho: number, borda = BORDA_ROLAGEM_PX): number {
  if (!(tamanho > 0)) return 0;
  const b = Math.min(borda, tamanho / 3);
  if (pos < b) return -Math.ceil(VELOCIDADE_MAX * Math.min(1, (b - pos) / b));
  if (pos > tamanho - b) return Math.ceil(VELOCIDADE_MAX * Math.min(1, (pos - (tamanho - b)) / b));
  return 0;
}

/** O toque andou além da folga antes do tempo: a pessoa está rolando a tela, não arrastando. */
export function passouDaFolga(dx: number, dy: number, folga = FOLGA_TOQUE_PX): boolean {
  return Math.hypot(dx, dy) > folga;
}

const AREA = "[data-arrastar-toque]";
const ZONA = "[data-zona-soltar]";
const IGNORAR = "input, textarea, select, [contenteditable='true'], [data-sem-arrastar]";
const MARCA_ALVO = "data-alvo-toque";
const MARCA_HTML = "data-arrastando-toque";
const MARCA_ORIGEM = "data-origem-toque";

type Carga = { dropEffect: string; effectAllowed: string; files: File[]; types: string[]; setData(t: string, v: string): void; getData(t: string): string; clearData(): void; setDragImage(): void };
function novaCarga(): Carga {
  const dados = new Map<string, string>();
  const carga: Carga = {
    dropEffect: "move", effectAllowed: "all", files: [], types: [],
    setData(t, v) { dados.set(t, v); carga.types = [...dados.keys()]; },
    getData(t) { return dados.get(t) ?? ""; },
    clearData() { dados.clear(); carga.types = []; },
    setDragImage() {},
  };
  return carga;
}

/** Dispara o evento nativo; devolve true quando a tela aceitou (preventDefault). */
function disparar(tipo: string, alvo: Element, x: number, y: number, carga: Carga): boolean {
  const ev = new MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window });
  Object.defineProperty(ev, "dataTransfer", { value: carga });
  return !alvo.dispatchEvent(ev);
}

function rolavel(el: Element, eixo: "x" | "y", sentido: number): boolean {
  const s = getComputedStyle(el);
  const o = eixo === "x" ? s.overflowX : s.overflowY;
  if (o !== "auto" && o !== "scroll") return false;
  if (eixo === "x") return sentido < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  return sentido < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
}
function quemRola(de: Element | null, eixo: "x" | "y", sentido: number): Element | null {
  for (let el = de; el && el !== document.documentElement; el = el.parentElement) if (rolavel(el, eixo, sentido)) return el;
  return null;
}

type Sessao = {
  origem: HTMLElement; area: Element; toque: number; x0: number; y0: number; x: number; y: number;
  espera: number | null; ativo: boolean; carga: Carga; fantasma: HTMLElement | null;
  zona: Element | null; aceita: boolean; quadro: number | null; sob: Element | null;
};

/** Liga o arrastar por toque no documento; devolve a função que desliga. */
export function instalarArrastarPorToque(anunciar: (texto: string) => void = () => {}): () => void {
  let s: Sessao | null = null;
  let ignorarCliqueAte = 0;

  const toqueDe = (e: TouchEvent, lista: TouchList = e.changedTouches) => {
    for (let i = 0; i < lista.length; i++) { const t = lista.item(i); if (t && t.identifier === s?.toque) return t; }
    return null;
  };
  const marcarZona = (zona: Element | null) => {
    if (!s || s.zona === zona) return;
    s.zona?.removeAttribute(MARCA_ALVO);
    zona?.setAttribute(MARCA_ALVO, "");
    s.zona = zona;
  };
  const sobre = () => {
    if (!s) return null;
    const el = document.elementFromPoint(s.x, s.y);
    // Telas que destacam o destino (pastas, linhas) desfazem o destaque ao receber a saída.
    if (s.sob && s.sob !== el && s.sob.isConnected) disparar("dragleave", s.sob, s.x, s.y, s.carga);
    s.sob = el;
    s.aceita = el ? disparar("dragover", el, s.x, s.y, s.carga) : false;
    marcarZona(s.aceita ? (el?.closest(ZONA) ?? null) : null);
    return el;
  };
  const moverFantasma = () => {
    if (s?.fantasma) s.fantasma.style.transform = `translate(${s.x - s.x0}px, ${s.y - s.y0}px) rotate(2deg) scale(1.03)`;
  };
  const rolar = () => {
    if (!s?.ativo) return;
    const el = document.elementFromPoint(s.x, s.y);
    const vx = velocidadeBorda(s.x, window.innerWidth);
    const vy = velocidadeBorda(s.y, window.innerHeight);
    let andou = false;
    // O dedo na borda costuma ficar fora do quadro (margem da página): aí vale a rolagem do próprio quadro.
    const achar = (eixo: "x" | "y", v: number) => quemRola(el, eixo, v) ?? quemRola(s?.area ?? null, eixo, v) ?? document.scrollingElement;
    if (vx) { const r = achar("x", vx); if (r) { const a = r.scrollLeft; r.scrollLeft += vx; andou ||= r.scrollLeft !== a; } }
    if (vy) { const r = achar("y", vy); if (r) { const a = r.scrollTop; r.scrollTop += vy; andou ||= r.scrollTop !== a; } }
    if (andou) sobre();
    s.quadro = requestAnimationFrame(rolar);
  };

  const encerrar = () => {
    if (!s) return;
    if (s.espera !== null) clearTimeout(s.espera);
    if (s.quadro !== null) cancelAnimationFrame(s.quadro);
    s.zona?.removeAttribute(MARCA_ALVO);
    s.fantasma?.remove();
    s.origem.removeAttribute(MARCA_ORIGEM);
    document.documentElement.removeAttribute(MARCA_HTML);
    document.removeEventListener("touchmove", aoMover);
    document.removeEventListener("touchend", aoSoltar);
    document.removeEventListener("touchcancel", aoCancelar);
    s = null;
  };

  const comecar = () => {
    if (!s) return;
    s.espera = null;
    const o = s.origem;
    if (!o.isConnected) return encerrar();
    s.ativo = true;
    disparar("dragstart", o, s.x0, s.y0, s.carga);
    const r = o.getBoundingClientRect();
    const f = o.cloneNode(true) as HTMLElement;
    f.removeAttribute("id");
    f.setAttribute("aria-hidden", "true");
    f.setAttribute("data-fantasma-toque", "");
    Object.assign(f.style, {
      position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      margin: "0", pointerEvents: "none", zIndex: "9999", opacity: "0.92", boxSizing: "border-box",
    });
    document.body.appendChild(f);
    o.setAttribute(MARCA_ORIGEM, "");
    s.fantasma = f;
    moverFantasma();
    document.documentElement.setAttribute(MARCA_HTML, "");
    try { navigator.vibrate?.(15); } catch { /* aparelho sem vibração */ }
    anunciar("Item selecionado. Arraste até o destino e solte.");
    sobre();
    s.quadro = requestAnimationFrame(rolar);
  };

  function aoMover(e: TouchEvent) {
    if (!s) return;
    const t = toqueDe(e);
    if (!t) return;
    if (!s.ativo) {
      if (passouDaFolga(t.clientX - s.x0, t.clientY - s.y0)) encerrar();
      return;
    }
    if (e.cancelable) e.preventDefault();
    s.x = t.clientX; s.y = t.clientY;
    moverFantasma();
    sobre();
  }
  function aoSoltar(e: TouchEvent) {
    if (!s || !toqueDe(e)) return;
    if (!s.ativo) return encerrar();
    if (e.cancelable) e.preventDefault();
    ignorarCliqueAte = Date.now() + 600;
    const { origem, carga, x, y } = s;
    const el = sobre();
    const aceita = s.aceita;
    encerrar();
    if (el && aceita) { disparar("drop", el, x, y, carga); anunciar("Item solto."); }
    else anunciar("Movimento cancelado.");
    disparar("dragend", origem, x, y, carga);
  }
  function aoCancelar() {
    if (!s) return;
    const { origem, carga, x, y, ativo } = s;
    encerrar();
    if (ativo) { disparar("dragend", origem, x, y, carga); anunciar("Movimento cancelado."); }
  }

  const aoTocar = (e: TouchEvent) => {
    if (s) { aoCancelar(); return; }
    if (e.touches.length !== 1) return;
    const alvo = e.target instanceof Element ? e.target : null;
    const origem = alvo?.closest<HTMLElement>("[draggable='true']");
    const t = e.changedTouches.item(0);
    const area = origem?.closest(AREA);
    if (!alvo || !origem || !t || !area || alvo.closest(IGNORAR)) return;
    s = {
      origem, area, toque: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY,
      espera: window.setTimeout(comecar, ESPERA_TOQUE_MS), ativo: false, carga: novaCarga(),
      fantasma: null, zona: null, aceita: false, quadro: null, sob: null,
    };
    // Sem passive: é o que permite segurar a rolagem da tela enquanto o item é arrastado.
    document.addEventListener("touchmove", aoMover, { passive: false });
    document.addEventListener("touchend", aoSoltar, { passive: false });
    document.addEventListener("touchcancel", aoCancelar);
  };
  // Durante o toque, o menu de contexto e o arrastar próprio do aparelho disputariam o gesto.
  const semMenu = (e: Event) => { if (s) e.preventDefault(); };
  const semNativo = (e: DragEvent) => { if (s && e.isTrusted) { e.preventDefault(); e.stopPropagation(); } };
  // Soltar não é clicar: sem isto o cartão abriria logo depois de ser movido.
  const semClique = (e: MouseEvent) => {
    if (Date.now() > ignorarCliqueAte) return;
    ignorarCliqueAte = 0;
    e.preventDefault(); e.stopPropagation();
  };

  document.addEventListener("touchstart", aoTocar, { passive: true });
  document.addEventListener("contextmenu", semMenu, true);
  document.addEventListener("dragstart", semNativo, true);
  document.addEventListener("click", semClique, true);
  return () => {
    encerrar();
    document.removeEventListener("touchstart", aoTocar);
    document.removeEventListener("contextmenu", semMenu, true);
    document.removeEventListener("dragstart", semNativo, true);
    document.removeEventListener("click", semClique, true);
  };
}
