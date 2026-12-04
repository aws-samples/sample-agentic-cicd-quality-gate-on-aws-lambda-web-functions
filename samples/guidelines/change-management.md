# AnyCompany Payments: change management

These rules apply to every change in AnyCompany Payments repositories.

## Feature flag names and access

Feature flags must be named `<team>.<feature>.<yyyy-mm>`, where `yyyy-mm` is the month the flag was created, and must be read with `flags.isEnabled()` from `@anycompany/flags`. Never read a feature flag from an environment variable.

Rationale: the flag service removes expired flags by date, and environment variables cannot be changed without a deployment.

- Compliant: `if (await flags.isEnabled("refunds.partial-refunds.2026-11")) { ... }`
- Non-compliant: `if (process.env.ENABLE_PARTIAL_REFUNDS === "true") { ... }`

## Keep migrations backward compatible

Changes under `migrations/` must be backward compatible with the code that is running. A migration must not drop or rename a column or attribute in the same release that stops using it.

Rationale: old and new code run side by side during a deployment.

- Compliant: add `amount_minor` now, and drop `amount` in a later release.
- Non-compliant: `ALTER TABLE refunds RENAME COLUMN amount TO amount_minor;`

## Update the changelog for public API changes

Changes to files under `api/` or to `openapi.yaml` should add an entry to `CHANGELOG.md`.

Rationale: partner integration teams read the changelog before each release.

## Reference a ticket in new TODO comments

New TODO comments should reference a ticket ID, such as `PAY-1234`.

- Compliant: `// TODO(PAY-1234): remove after the migration`
- Non-compliant: `// TODO: fix later`

## Import order

Imports may be grouped as `@anycompany/*` packages first, then third-party packages, then relative paths.
