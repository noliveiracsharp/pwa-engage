- Contract terms live per tenant in clientes_contratos (never on the shared empresas row); termination math is pure in src/lib/rescisao.ts and the browser sends the plan to fn_rescisao_efetivar, which recalculates using saved terms and cancels only unpaid open monthly receivables of the selected offer (or proven legacy monthly titles) — one tested rule source.
- Síndico and staff share contratos_rescisoes and DiagnosticoForm; the public page /rescisao/$token reads/writes only via fn_rescisao_publica_* (anon, token-scoped), links always on atendeai.co.
- Síndico self-service: Meu Condomínio → Configurações calls fn_rescisao_portal_sindico (cond_atend_eh_gestor), which reuses/creates a token and opens /rescisao/$token — same form and engine as the staff link.

- Contract selection uses offer IDs, with offer-specific overrides in clientes_contratos_ofertas; legacy terms remain separate, so product installments and other monthly contracts survive termination.
- Apply conectcon-rescisao-contratacoes.sql after the base and portal scripts; its financial trigger blocks regenerated monthly charges beyond the effective cutoff.
- SQL reads the persisted kanban flag `etapa_ganha` via JSON, not the UI alias `ganha`; missing flags retain activation/billing eligibility without inventing won stages.
