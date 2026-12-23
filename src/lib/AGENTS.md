- `fn_lista_*` procedures stay inlinable (SQL, STABLE, INVOKER, no `SET` clause) so company filters use indexes; global badges use counting RPCs, never full-table reads.
- Recurring-coverage report: rules in pure tested src/lib/cobertura-recorrencia.ts; only recurring revenue covers payroll+fixed costs.
- Coverage cards use referenciaCobertura (last processed month); historical-average hiring margins remain separate and labeled to preserve the safety rule.
- Only recurring coverage opts into full-month period expansion and month-count navigation; shared financial day presets retain exact dates and day-count navigation.
- WhatsApp link buttons use separarLink without stripping prose or line breaks; trailing prose punctuation stays outside the URL, and rejected buttons fall back to the original text to prevent message loss.
- Reimbursements: one payable per installment (parcelasReembolso) with parceiro_id = fornecedor_id; never receivables.
- useTableRows drops only the company filter when the database reports `empresa_id` missing (child tables; coluna-empresa.ts), same procedure, never under escopoFinanceiro; screens that rewrite child rows on save block editing until they load.
- Flow HTTP block: executarHttp (fluxos-externo.ts, tested) owns retry/time budget/single-output rules for webhook, test function and simulator; request templates are copies stored per company via fn_fluxo(s)_http_modelo* INVOKER RPCs (conectcon-fluxos-http-modelos.sql), so RLS decides access and edits never reach saved flows.

- Fiscal suggestions use the Gateway SDK behind authenticated functions; reviewed bulk writes use a row-locked INVOKER RPC so preservation is enforced at save time.
