import express from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { declareDiscoveryExtension, withBazaar } from "@x402/extensions/bazaar";
import { generateJwt } from "@coinbase/cdp-sdk/auth";

const PORT = Number(process.env.PORT || 4027);
const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";
const DEFAULT_NETWORK = "eip155:84532";
const DEFAULT_PRICE = "$0.002";

function parseUsd(value) {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return null;
  const match = value.match(/\$?\s*([0-9]+(?:\.[0-9]+)?)/);
  return match ? Number(match[1]) : null;
}

function hostLooksRisky(url) {
  const hostname = new URL(url).hostname.toLowerCase();
  const parts = hostname.split(".");
  const hasTooManySubdomains = parts.length > 4;
  const hasRawIp = /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
  const hasSuspiciousWords = /(free-money|airdrop|wallet-drain|double|guaranteed-profit)/.test(hostname);
  return hasTooManySubdomains || hasRawIp || hasSuspiciousWords;
}

export function checkEndpoint(input) {
  const endpointUrl = input.endpoint_url;
  const task = String(input.task || "").trim();
  const priceUsd = parseUsd(input.price_usd ?? input.price);
  const maxBudgetUsd = parseUsd(input.max_budget_usd ?? input.max_budget);
  const hasSchema = Boolean(input.input_schema || input.output_schema || input.openapi_url);
  const hasEvidence = Boolean(input.recent_activity || input.successful_settlements || input.source_reputation);
  const reasons = [];
  const warnings = [];

  if (!endpointUrl) {
    return {
      decision: "reject",
      score: 0,
      reasons: ["Missing endpoint_url."],
      warnings: [],
      recommended_max_price_usd: 0
    };
  }

  try {
    new URL(endpointUrl);
  } catch {
    return {
      decision: "reject",
      score: 0,
      reasons: ["endpoint_url is not a valid URL."],
      warnings: [],
      recommended_max_price_usd: 0
    };
  }

  let score = 65;

  if (!task) {
    score -= 12;
    warnings.push("No task was provided, so usefulness cannot be matched to intent.");
  } else {
    reasons.push("Task intent was provided.");
  }

  if (priceUsd == null) {
    score -= 18;
    warnings.push("No machine-readable price was provided.");
  } else if (maxBudgetUsd != null && priceUsd > maxBudgetUsd) {
    score -= 35;
    warnings.push(`Price ${priceUsd} is above max budget ${maxBudgetUsd}.`);
  } else {
    reasons.push("Price is present and within the stated budget.");
  }

  if (hasSchema) {
    score += 12;
    reasons.push("The endpoint exposes schema or OpenAPI metadata.");
  } else {
    score -= 12;
    warnings.push("No input/output schema was provided.");
  }

  if (hasEvidence) {
    score += 10;
    reasons.push("Some reputation or recent-activity evidence was provided.");
  } else {
    warnings.push("No recent activity or reputation evidence was provided.");
  }

  if (hostLooksRisky(endpointUrl)) {
    score -= 25;
    warnings.push("The endpoint host has a suspicious structure or wording.");
  }

  score = Math.max(0, Math.min(100, score));

  let decision = "pay";
  if (score < 50) decision = "reject";
  else if (score < 75) decision = "manual_review";

  return {
    decision,
    score,
    reasons,
    warnings,
    recommended_max_price_usd: maxBudgetUsd ?? Math.max(0.001, Number(((priceUsd ?? 0.005) * 1.25).toFixed(4))),
    next_step:
      decision === "pay"
        ? "Proceed with payment if the agent still needs this exact result."
        : decision === "manual_review"
          ? "Ask for confirmation or compare with alternatives before paying."
          : "Do not pay this endpoint for the current task."
  };
}

export function getX402Settings(env = process.env) {
  return {
    enabled: Boolean(env.X402_PAY_TO),
    payTo: env.X402_PAY_TO || "",
    network: env.X402_NETWORK || DEFAULT_NETWORK,
    price: env.X402_PRICE || DEFAULT_PRICE,
    facilitatorUrl: env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL,
    cdpApiKeyId: env.CDP_API_KEY_ID || "",
    cdpApiKeySecret: env.CDP_API_KEY_SECRET || "",
    cdpBearerToken: env.CDP_BEARER_TOKEN || ""
  };
}

export function buildX402Routes(settings = getX402Settings()) {
  return {
    "POST /v1/check": {
      accepts: {
        scheme: "exact",
        price: settings.price,
        network: settings.network,
        payTo: settings.payTo,
        maxTimeoutSeconds: 60
      },
      description:
        "Pre-payment risk and usefulness check for AI agents deciding whether to pay an x402 endpoint.",
      mimeType: "application/json",
      serviceName: "Agent Paycheck",
      tags: ["x402", "agent-payments", "risk-check", "prepayment"],
      extensions: declareDiscoveryExtension({
        method: "POST",
        bodyType: "json",
        input: {
          endpoint_url: "https://example.com/x402/search",
          task: "check current product availability before purchase",
          price_usd: 0.002,
          max_budget_usd: 0.01,
          output_schema: { available: "boolean" },
          recent_activity: { last_30_days: 120 }
        },
        inputSchema: {
          properties: {
            endpoint_url: { type: "string" },
            task: { type: "string" },
            price_usd: { type: ["number", "string"] },
            max_budget_usd: { type: ["number", "string"] },
            input_schema: { type: "object" },
            output_schema: { type: "object" },
            openapi_url: { type: "string" },
            recent_activity: { type: "object" },
            successful_settlements: { type: ["number", "object"] },
            source_reputation: { type: "object" }
          },
          required: ["endpoint_url", "task"]
        },
        output: {
          example: {
            decision: "pay",
            score: 87,
            reasons: [
              "Task intent was provided.",
              "Price is present and within the stated budget.",
              "The endpoint exposes schema or OpenAPI metadata."
            ],
            warnings: [],
            recommended_max_price_usd: 0.01,
            next_step: "Proceed with payment if the agent still needs this exact result."
          },
          schema: {
            properties: {
              decision: { type: "string", enum: ["pay", "manual_review", "reject"] },
              score: { type: "number", minimum: 0, maximum: 100 },
              reasons: { type: "array", items: { type: "string" } },
              warnings: { type: "array", items: { type: "string" } },
              recommended_max_price_usd: { type: "number" },
              next_step: { type: "string" }
            },
            required: ["decision", "score", "reasons", "warnings", "recommended_max_price_usd", "next_step"]
          }
        }
      })
    }
  };
}

function addX402Middleware(app, settings) {
  if (!settings.enabled) return;

  const facilitatorConfig = { url: settings.facilitatorUrl };

  if (settings.cdpApiKeyId && settings.cdpApiKeySecret) {
    const facilitatorUrl = new URL(settings.facilitatorUrl);
    const authFor = async (operation) => {
      const operationConfig = {
        supported: { method: "GET", path: "/supported" },
        verify: { method: "POST", path: "/verify" },
        settle: { method: "POST", path: "/settle" },
        bazaar: { method: "GET", path: "/discovery/resources" }
      }[operation];
      const jwt = await generateJwt({
        apiKeyId: settings.cdpApiKeyId,
        apiKeySecret: settings.cdpApiKeySecret,
        requestMethod: operationConfig.method,
        requestHost: facilitatorUrl.host,
        requestPath: `${facilitatorUrl.pathname.replace(/\/+$/, "")}${operationConfig.path}`,
        expiresIn: 120
      });
      return { Authorization: `Bearer ${jwt}` };
    };

    facilitatorConfig.createAuthHeaders = async () => ({
      verify: await authFor("verify"),
      settle: await authFor("settle"),
      supported: await authFor("supported"),
      bazaar: await authFor("bazaar")
    });
  } else if (settings.cdpBearerToken) {
    facilitatorConfig.createAuthHeaders = async () => ({
      verify: { Authorization: `Bearer ${settings.cdpBearerToken}` },
      settle: { Authorization: `Bearer ${settings.cdpBearerToken}` },
      supported: { Authorization: `Bearer ${settings.cdpBearerToken}` },
      bazaar: { Authorization: `Bearer ${settings.cdpBearerToken}` }
    });
  }

  const facilitatorClient = withBazaar(new HTTPFacilitatorClient(facilitatorConfig));
  const resourceServer = new x402ResourceServer(facilitatorClient).register(
    settings.network,
    new ExactEvmScheme()
  );

  app.use(
    paymentMiddleware(
      buildX402Routes(settings),
      resourceServer,
      { appName: "Agent Paycheck", testnet: settings.network !== "eip155:8453" },
      undefined,
      true
    )
  );
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function renderDocsPage(settings) {
  const baseUrl = "https://agent-paycheck.onrender.com";
  const sampleInput = buildX402Routes({
    ...settings,
    payTo: settings.payTo || "0x0000000000000000000000000000000000000000"
  })["POST /v1/check"].extensions.bazaar.info.input.body;
  const sampleJson = JSON.stringify(sampleInput, null, 2);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Agent Paycheck</title>
    <style>
      :root {
        color-scheme: light;
        --ink: #172033;
        --muted: #5d6678;
        --line: #d9dee8;
        --panel: #f7f8fb;
        --accent: #2557d6;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: Arial, Helvetica, sans-serif;
        color: var(--ink);
        background: #ffffff;
        line-height: 1.5;
      }
      main {
        width: min(960px, calc(100% - 32px));
        margin: 0 auto;
        padding: 48px 0 64px;
      }
      header {
        border-bottom: 1px solid var(--line);
        padding-bottom: 28px;
        margin-bottom: 28px;
      }
      h1 {
        font-size: clamp(36px, 6vw, 68px);
        line-height: 1;
        margin: 0 0 16px;
        letter-spacing: 0;
      }
      h2 {
        font-size: 24px;
        margin: 34px 0 12px;
      }
      p {
        color: var(--muted);
        font-size: 18px;
        max-width: 760px;
      }
      a { color: var(--accent); }
      .summary {
        font-size: 22px;
        color: var(--ink);
      }
      .facts {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        gap: 12px;
        margin: 24px 0;
      }
      .fact {
        border: 1px solid var(--line);
        border-radius: 8px;
        padding: 16px;
        background: var(--panel);
      }
      .label {
        color: var(--muted);
        font-size: 13px;
        text-transform: uppercase;
        letter-spacing: .06em;
        margin-bottom: 6px;
      }
      code, pre {
        font-family: Consolas, Monaco, "Courier New", monospace;
      }
      pre {
        overflow: auto;
        background: #101828;
        color: #f8fafc;
        border-radius: 8px;
        padding: 18px;
      }
      .endpoint {
        overflow-wrap: anywhere;
        font-weight: 700;
      }
      .note {
        border-left: 4px solid var(--accent);
        padding: 12px 16px;
        background: var(--panel);
        color: var(--ink);
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>Agent Paycheck</h1>
        <p class="summary">A tiny paid API that helps AI agents decide whether another x402 endpoint is worth paying before they spend money.</p>
      </header>

      <section class="facts" aria-label="Service facts">
        <div class="fact">
          <div class="label">Paid Endpoint</div>
          <div class="endpoint">POST /v1/check</div>
        </div>
        <div class="fact">
          <div class="label">Price</div>
          <div>${escapeHtml(settings.price)}</div>
        </div>
        <div class="fact">
          <div class="label">Network</div>
          <div>${escapeHtml(settings.network)}</div>
        </div>
        <div class="fact">
          <div class="label">Payment</div>
          <div>${settings.enabled ? "x402 enabled" : "x402 disabled"}</div>
        </div>
      </section>

      <h2>What It Does</h2>
      <p>Agent Paycheck scores a paid endpoint before an agent pays for it. It returns <code>pay</code>, <code>manual_review</code>, or <code>reject</code> with reasons, warnings, and a recommended maximum price.</p>

      <h2>Use It</h2>
      <p class="endpoint">${baseUrl}/v1/check</p>
      <pre><code>curl -X POST ${baseUrl}/v1/check \\
  -H "content-type: application/json" \\
  -d '${escapeHtml(JSON.stringify(sampleInput))}'</code></pre>

      <h2>Sample Input</h2>
      <pre><code>${escapeHtml(sampleJson)}</code></pre>

      <h2>Discovery</h2>
      <p>Machine-readable metadata is available at <a href="/.well-known/agent-paycheck.json">/.well-known/agent-paycheck.json</a>. Health check is available at <a href="/health">/health</a>.</p>

      <p class="note">This is meant to be a cheap guardrail in front of agent-to-agent payments, not a guarantee that any endpoint is safe or valuable.</p>
    </main>
  </body>
</html>`;
}

export function createApp(env = process.env) {
  const settings = getX402Settings(env);
  const app = express();

  app.set("trust proxy", true);
  app.use(express.json({ limit: "100kb" }));
  addX402Middleware(app, settings);

  app.get(["/", "/docs"], (_req, res) => {
    res.type("html").send(renderDocsPage(settings));
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/.well-known/agent-paycheck.json", (_req, res) => {
    res.json({
      name: "Agent Paycheck",
      category: "agent-payments-risk",
      x402_enabled: settings.enabled,
      price: settings.price,
      network: settings.network,
      facilitator_url: settings.facilitatorUrl,
      input_schema: {
        endpoint_url: "string",
        task: "string",
        price_usd: "number|string",
        max_budget_usd: "number|string",
        input_schema: "object optional",
        output_schema: "object optional",
        recent_activity: "object optional"
      },
      output_schema: {
        decision: "pay|manual_review|reject",
        score: "number 0-100",
        reasons: "string[]",
        warnings: "string[]",
        recommended_max_price_usd: "number",
        next_step: "string"
      },
      sample_input: buildX402Routes({ ...settings, payTo: settings.payTo || "0x0000000000000000000000000000000000000000" })[
        "POST /v1/check"
      ].extensions.bazaar.info.input.body
    });
  });

  app.post("/v1/check", (req, res) => {
    res.json(checkEndpoint(req.body || {}));
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createApp().listen(PORT, () => {
    const settings = getX402Settings();
    console.log(`Agent Paycheck listening on http://localhost:${PORT}`);
    console.log(`x402 payments ${settings.enabled ? "enabled" : "disabled"} (${settings.network}, ${settings.price})`);
  });
}
