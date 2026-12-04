# AnyCompany Payments: data handling

These rules apply to code and infrastructure templates in AnyCompany Payments repositories.

## Store money as integer minor units

Money amounts must be integers in minor units (for example cents), in a field whose name ends in `Minor`, with the ISO 4217 code in `currency`. Never use floating point for money, such as `parseFloat` or decimal literals like `9.99`.

Rationale: floating-point rounding breaks the daily ledger reconciliation.

- Compliant: `{ amountMinor: 1999, currency: "EUR" }`
- Non-compliant: `{ amount: parseFloat(req.body.amount) }`

## Never put customer IDs in logs

Log messages and log fields must not contain a customer ID. Log `customerRef(customerId)` from `@anycompany/observability` instead.

Rationale: logs leave the cardholder data environment, and support can resolve a `customerRef` hash when needed.

- Compliant: `logger.info("Refund requested", { customer: customerRef(customerId) });`
- Non-compliant: ``logger.info(`Refund requested by ${customerId}`);``

## Tag tables that hold customer data

A change that adds a DynamoDB table holding customer data, or adds a customer data attribute to a table, must set a `data-classification` tag of `confidential` or `restricted` on the table.

Rationale: the data protection team finds and audits customer data by this tag.

- Compliant: `Tags: [{ Key: data-classification, Value: restricted }]`
- Non-compliant: a new `AWS::DynamoDB::Table` with customer data and no `data-classification` tag

## Format amounts for display with formatMoney

Format amounts for display only with `formatMoney()` from `@anycompany/money`.

Rationale: it applies the correct number of minor digits per currency.

- Compliant: `formatMoney(amountMinor, currency)`
- Non-compliant: `(amountMinor / 100).toFixed(2)`
