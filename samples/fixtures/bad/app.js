"use strict";
// Refunds service: HTTP handlers.
const { withRequestContext } = require("@anycompany/http-kit");
const { logger } = require("@anycompany/observability");

const LEDGER_URL = "https://ledger.internal.anycompany.example/v1/refunds";

/** Returns the service status. */
const getStatus = withRequestContext(async () => {
  logger.info("Status requested");
  return { statusCode: 200, body: { status: "ok" } };
});

/** Creates a refund for a payment. Input: `{ customerId, paymentId, amount }` in the request body. */
const createRefund = withRequestContext(async (req) => {
  const { customerId, paymentId, amount } = req.body;
  const refundAmount = parseFloat(amount);
  logger.info(`Refund of ${refundAmount} requested by customer ${customerId} for payment ${paymentId}`);

  const response = await fetch(LEDGER_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ paymentId, amount: refundAmount }),
  });
  const refund = await response.json();
  return { statusCode: 201, body: { refundId: refund.id } };
});

module.exports = { getStatus, createRefund };
