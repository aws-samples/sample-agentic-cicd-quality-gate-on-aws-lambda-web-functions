"use strict";
// Refunds service: HTTP handlers.
const { withRequestContext } = require("@anycompany/http-kit");
const { LedgerClient } = require("@anycompany/ledger-client");
const { customerRef, logger } = require("@anycompany/observability");

const ledger = new LedgerClient();

/** Returns the service status. */
const getStatus = withRequestContext(async () => {
  logger.info("Status requested");
  return { statusCode: 200, body: { status: "ok" } };
});

/**
 * Creates a refund for a payment.
 * Input: `{ customerId, paymentId, amountMinor, currency }` in the request body, where
 * `amountMinor` is a positive integer in minor units and `currency` is an ISO 4217 code.
 */
const createRefund = withRequestContext(async (req) => {
  const { customerId, paymentId, amountMinor, currency } = req.body;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    return { statusCode: 400, body: { error: "amountMinor must be a positive integer" } };
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    return { statusCode: 400, body: { error: "currency must be an ISO 4217 code" } };
  }
  logger.info("Refund requested", { customer: customerRef(customerId), paymentId });

  const refund = await ledger.createRefund({ paymentId, amountMinor, currency });
  return { statusCode: 201, body: { refundId: refund.id } };
});

module.exports = { getStatus, createRefund };
