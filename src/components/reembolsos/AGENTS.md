- New reimbursements store one despesas_lancamentos header with JSON itens; the global installment schedule applies to the reimbursable total, excluding corporate-card items. Legacy single expenses and WhatsApp creation remain compatible.
- Km value = km × R$/km via pure kmPercorrido/valorDeslocamento in src/lib/reembolsos.ts; R$/km comes exclusively from the current company despesas_politica.valor_km (Configurações), read-only and derived on each render (never snapshotted per row), so asynchronous loading cannot freeze zero, category 'km' falls back to 'transporte' until atendeai-reembolsos-lote-km.sql runs.

- New reimbursement drafts start empty; one searchable category picker creates receipt or km rows, and category changes preserve entered fields and attachments so removing every row never blocks adding another.
- Km attachments reuse private reimbursement uploads without OCR; receipt OCR must never overwrite the calculated km amount.

- Approval uses fn_reembolso_aprovar (INVOKER, permission check + RLS + row lock + transaction), preventing repeat approvals from duplicating payables. Explicit fn_reembolso_unir only merges selected pending records of the same company/user/schedule, preserving items and attachments.
- Payment dates in the list come from fn_reembolsos_pagamentos (DEFINER, own-or-manager scope) with tabelaLeitura fallback; pure rules in pagamentosReembolso (src/lib/reembolsos.ts) — a read failure never blocks the list, and the expense stays anchored to its own date.
