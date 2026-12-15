import { createFileRoute, redirect } from "@tanstack/react-router";

// A compra online por plano foi descontinuada: os planos são os serviços recorrentes do catálogo,
// contratados com a equipe comercial. O endereço antigo leva de volta à página inicial.
export const Route = createFileRoute("/checkout")({
  staticData: { sitemap: false },
  beforeLoad: () => {
    throw redirect({ to: "/", hash: "planos", statusCode: 301 });
  },
});
