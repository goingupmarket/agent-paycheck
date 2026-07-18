import { CdpX402Client } from "@coinbase/cdp-sdk/x402";
import { wrapFetchWithPayment, decodePaymentResponseHeader } from "@x402/fetch";

const client = new CdpX402Client();
const fetchWithPayment = wrapFetchWithPayment(globalThis.fetch, client);

const response = await fetchWithPayment("https://agent-paycheck.onrender.com/v1/check", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    endpoint_url: "https://example.com/x402/search",
    task: "check product availability before paying another agent",
    price_usd: 0.002,
    max_budget_usd: 0.01,
    output_schema: { available: "boolean" },
    recent_activity: { last_30_days: 120 }
  })
});

console.log("Status:", response.status);
console.log("Body:", await response.text());

const paymentResponse = response.headers.get("payment-response");
if (paymentResponse) {
  console.log("Payment response:", decodePaymentResponseHeader(paymentResponse));
}
