import type { Row } from "@/lib/row";

const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** Compara pelos últimos 8 dígitos (ignora DDI/DDD e o 9º dígito). */
export function mesmoTelefone(a: unknown, b: unknown): boolean {
  const x = digitos(a), y = digitos(b);
  return x.length >= 8 && y.length >= 8 && x.slice(-8) === y.slice(-8);
}

/** Cliente já cadastrado com o telefone do contato (evita duplicar o lead em Clientes). */
export function clientePorTelefone(parceiros: Row[], telefone: unknown): Row | null {
  if (digitos(telefone).length < 8) return null;
  return parceiros.find((p) => p["is_cliente"] === true &&
    [p["telefone1"], p["telefone2"], p["telefone"], p["celular"]].some((t) => mesmoTelefone(t, telefone))) ?? null;
}
