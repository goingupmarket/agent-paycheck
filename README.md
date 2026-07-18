# Agent Paycheck

Agent Paycheck is a small pre-payment check for AI agents. Before an agent pays an x402 endpoint, it can ask:

> Is this endpoint worth paying for this task, at this price, with this metadata?

The first version returns one of:

- `pay`
- `manual_review`
- `reject`

## Why This Wedge

Agents are starting to buy API calls automatically, but the buying step needs a guardrail. Generic scraping and web automation are already crowded, especially now that large actor marketplaces can expose thousands of paid tools over x402. A cheap, boring, frequently-called pre-payment check can sit in front of many agent workflows instead of depending on one niche.

## Run Locally

```bash
npm test
npm start
```

Then call:

```bash
curl -s http://localhost:4027/v1/check \
  -H 'content-type: application/json' \
  -d '{
    "endpoint_url": "https://example.com/x402/search",
    "task": "check current product availability before purchase",
    "price_usd": 0.002,
    "max_budget_usd": 0.01,
    "output_schema": {"available": "boolean"},
    "recent_activity": {"last_30_days": 120}
  }'
```

## Next Build Step

Deploy `POST /v1/check` with the production environment values in `.env.production.example`. The starter price is `$0.002` per check, with a later deep-check endpoint at `$0.02` that probes liveness, schema quality, and price anomaly risk.

Production payment settings:

```bash
X402_PAY_TO=0x3772E91C287B7bE00a67Cfb2A72CC5Fb5958af06
X402_NETWORK=eip155:8453
X402_PRICE=$0.002
X402_FACILITATOR_URL=https://api.cdp.coinbase.com/platform/v2/x402
CDP_API_KEY_ID=<set in Render secrets>
CDP_API_KEY_SECRET=<set in Render secrets>
```

## Discovery Metadata

The machine-readable service metadata lives at:

```text
/.well-known/agent-paycheck.json
```

For x402 Bazaar, the paid route should declare:

- clear `description`
- `mimeType: application/json`
- Bazaar discovery enabled
- example input under the Bazaar extension
- `paymentPayload.resource` set during settlement

## Deploy on Render

1. Push this project to a GitHub repository.
2. Open Render and choose `New` > `Blueprint`.
3. Connect the repository.
4. Render will read `render.yaml`.
5. After deploy, open `/health` to confirm the service is live.

The production x402 settings are already included in `render.yaml`.
