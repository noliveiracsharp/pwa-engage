- Assembly proxies use one lifecycle via cond_procuracao_* RPCs for resident requests and desk registration; approved delegates vote per represented unit, never by multiplying their own ballot.
- Assembly management combines condominium scope with explicit section permissions or an active syndic/subsyndic link; mere company visibility must never make a resident a desk member.
- Preserve existing ballots and legacy desk-only proxies; revocation removes future representation, not audit history, and owners must retain a read/revoke path after delegating.
- Proxy documents use the dedicated private assembleias-procuracoes bucket; authorized legacy documents retain cond-documentos paths so existing files remain readable.
- Dates use a bounded scheduling-only CampoData mode, so assembly validation never restricts historical dates elsewhere.

- Unified board contacts use cond_diretoria_listar + diretoria-data.ts across maintenance, board, tickets and space rules; mandate saving is atomic and never clears other syndics.
- Unit permission switches use cond_vinculo_permissao_salvar and the returned saved row; responsibility is per link and never grants financial management access.
- Condo maintenance completion uses cond_manutencao_concluir to claim completion once; notification failures are separate, with channel deduplication and no uncertain-send retries, and mail reuses cobranca-regua cond_aviso_email.
- Condo preventive OS creation goes through gerarOsDoPlano (ManutencoesCondPanel), which reuses an existing OS for the same plan+day; late-completion justification is appended to observacoes (no schema change).

- Maintenance settings use cond_manutencoes_config_ler/salvar only; new plans capture defaults, existing schedules retain their own values, and near dates prompt without changing maintenance type.
- Configured notification channels filter the existing delivery path; cond_manutencao_validar_atraso enforces the configured justification requirement on completion without changing ERP-only orders.
- Starting an OS keeps its editor open and merges the saved status without resetting checklist drafts; failed notices keep the concluded OS read-only with safe per-channel diagnosis.
- Maintenance WhatsApp resolves the condo instance once per completion, then its persisted administradora, parent (parceiro_pai_id/empresa_pai_id) and owner (empresa_id) in that order; never fall back after dispatch or use the user's active company.
- Maintenance plans and OS keep "where" (free-text local, suggested from cond_espacos and asset locations) separate from the optional asset, so cleaning-type services need no asset.
- Maintenance authorship is set by the manut_registro_autoria trigger (criado_por/criado_por_nome, immutable; plan-generated orders inherit the plan's author and technician), never by the browser; the technician is tecnico_usuario_id (ERP) or free-text tecnico_nome (condo) and display rules are pure in src/lib/manutencoes-autoria.ts.
- A provider's order for a condo client stays the provider's row (no condominio_id): the condo reads it only through cond_manutencoes_prestadoras (match by client id only — the condo can edit its own CNPJ, so CNPJ equality is never a link) and shows it read-only as "Realizada por"; never write condominio_id on ERP orders, since condo RLS, completion and delay rules assume empresa_id = condominio_id.

- Condo sending channels: the condo's own e-mail/WhatsApp live in the company tables keyed by the condo id; the fallback order (condo → administradora → parent) is defined once in SQL (cond_envio_cadeia, conectcon-condominios-canais-envio.sql) and read by both the cobranca-regua engine and the Canais de envio tab, so the screen shows who actually sends.
- Access links from a unit go through the engine action cond_link_acesso (WhatsApp first, e-mail only without a phone): permission and contact come from cond_link_acesso_contexto, never from the browser, and the link opens /reset-password with token_hash so previews cannot consume it.
