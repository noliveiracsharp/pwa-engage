/** Commit e momento do build, gravados na geração do sistema (vite.config.ts). */
export const COMMIT: string = typeof __COMMIT_HASH__ === "string" ? __COMMIT_HASH__ : "";

export function dataDoBuild(): string {
  const n = typeof __BUILD_ID__ === "string" ? Number(__BUILD_ID__) : NaN;
  if (!Number.isFinite(n) || n <= 0) return "";
  return new Date(n).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
