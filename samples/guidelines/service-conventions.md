# AnyCompany Payments: service conventions

These rules apply to JavaScript and TypeScript services in AnyCompany Payments repositories.

## Wrap HTTP handlers with withRequestContext

Every exported HTTP handler must be wrapped with `withRequestContext()` from `@anycompany/http-kit`.

Rationale: the wrapper propagates the `x-anycompany-correlation-id` header, which on-call uses to trace a payment across services.

- Compliant: `export const getRefund = withRequestContext(async (req) => { ... });`
- Non-compliant: `export async function getRefund(req) { ... }`

## Call the ledger only through LedgerClient

Never call the payments ledger HTTP API (`ledger.internal.anycompany.example`) directly. Always use `LedgerClient` from `@anycompany/ledger-client`.

Rationale: the client adds idempotency keys and retries, so a retried request cannot post the same entry twice.

- Compliant: `await ledger.createRefund({ paymentId, amountMinor, currency });`
- Non-compliant: `await fetch("https://ledger.internal.anycompany.example/v1/refunds", { method: "POST", ... });`

## Use the shared logger

Log with `logger` from `@anycompany/observability`, not `console.log`, `console.error`, or another logging library.

Rationale: only the shared logger adds the correlation ID and sends logs to the central log store.

- Compliant: `logger.info("Refund created", { refundId });`
- Non-compliant: `console.log("Refund created", refundId);`

## Handler file names

Files that export HTTP handlers may be named `<resource>.handler.js` or `<resource>.handler.ts`.

Rationale: the name makes handlers easy to find.
