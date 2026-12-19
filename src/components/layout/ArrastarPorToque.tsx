import { useEffect, useRef } from "react";
import { instalarArrastarPorToque } from "@/lib/arrastar-toque";

/**
 * Liga o arrastar com o dedo nos quadros marcados com data-arrastar-toque (Kanban, Planner,
 * Projetos e Tarefas). O mouse continua usando o arrastar nativo, sem passar por aqui.
 */
export function ArrastarPorToque() {
  const aviso = useRef<HTMLDivElement>(null);
  useEffect(() => instalarArrastarPorToque((texto) => { if (aviso.current) aviso.current.textContent = texto; }), []);
  return <div ref={aviso} aria-live="polite" role="status" className="sr-only" />;
}
