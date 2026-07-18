import test from "node:test";
import assert from "node:assert/strict";
import { buildX402Routes, checkEndpoint, createApp, getX402Settings } from "../src/server.js";

test("rejects missing endpoint URL", () => {
  const result = checkEndpoint({ task: "find a product", price_usd: 0.01 });
  assert.equal(result.decision, "reject");
});

test("allows a low-risk endpoint within budget", () => {
  const result = checkEndpoint({
    endpoint_url: "https://example.com/x402/search",
    task: "check product availability",
    price_usd: 0.002,
    max_budget_usd: 0.01,
    output_schema: { available: "boolean" },
    recent_activity: { last_30_days: 120 }
  });
  assert.equal(result.decision, "pay");
  assert.ok(result.score >= 75);
});

test("flags an endpoint above budget", () => {
  const result = checkEndpoint({
    endpoint_url: "https://example.com/x402/search",
    task: "check product availability",
    price_usd: 0.2,
    max_budget_usd: 0.01
  });
  assert.notEqual(result.decision, "pay");
});

test("builds Bazaar-ready x402 route metadata", () => {
  const settings = getX402Settings({
    X402_PAY_TO: "0x1111111111111111111111111111111111111111",
    X402_NETWORK: "eip155:84532",
    X402_PRICE: "$0.002"
  });
  const routes = buildX402Routes(settings);
  const route = routes["POST /v1/check"];

  assert.equal(settings.enabled, true);
  assert.equal(route.accepts.scheme, "exact");
  assert.equal(route.accepts.payTo, "0x1111111111111111111111111111111111111111");
  assert.equal(route.mimeType, "application/json");
  assert.equal(route.extensions.bazaar.info.input.type, "http");
  assert.equal(route.extensions.bazaar.info.input.bodyType, "json");
});

test("serves the check endpoint over HTTP when payments are disabled", async () => {
  const app = createApp({});
  const server = app.listen(0);

  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/v1/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        endpoint_url: "https://example.com/x402/search",
        task: "check product availability",
        price_usd: 0.002,
        max_budget_usd: 0.01,
        output_schema: { available: "boolean" },
        recent_activity: { last_30_days: 120 }
      })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.decision, "pay");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("returns payment required when x402 is enabled and payment is missing", async () => {
  const app = createApp({
    X402_PAY_TO: "0x3772E91C287B7bE00a67Cfb2A72CC5Fb5958af06",
    X402_NETWORK: "eip155:84532",
    X402_PRICE: "$0.002",
    X402_FACILITATOR_URL: "https://x402.org/facilitator"
  });
  const server = app.listen(0);

  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/v1/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        endpoint_url: "https://example.com/x402/search",
        task: "check product availability",
        price_usd: 0.002,
        max_budget_usd: 0.01
      })
    });

    assert.equal(response.status, 402);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
