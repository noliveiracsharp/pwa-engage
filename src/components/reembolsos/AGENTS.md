- New reimbursements open LoteDespesasSheet: each row (receipt with OCR or km) is inserted as its own despesas_lancamentos row with its own parcelas, so approval, Contas a Pagar and the WhatsApp agent keep working per item; editing still uses the single DespesaSheet.
- Km value = km × R$/km via pure kmPercorrido/valorDeslocamento in src/lib/reembolsos.ts; R$/km comes exclusively from the current company despesas_politica.valor_km (Configurações), read-only and derived on each render (never snapshotted per row), so asynchronous loading cannot freeze zero, category 'km' falls back to 'transporte' until atendeai-reembolsos-lote-km.sql runs.

- New reimbursement drafts start empty; one searchable category picker creates receipt or km rows, and category changes preserve entered fields and attachments so removing every row never blocks adding another.
- Km attachments reuse private reimbursement uploads without OCR; receipt OCR must never overwrite the calculated km amount.
