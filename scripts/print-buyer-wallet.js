import { CdpX402Client } from "@coinbase/cdp-sdk/x402";

const client = new CdpX402Client();
const { evmAddress, svmAddress } = await client.getAddresses();

console.log("Fund this EVM address with USDC on Base:");
console.log(evmAddress);
console.log("");
console.log("Solana address, not needed for this Base test:");
console.log(svmAddress);
