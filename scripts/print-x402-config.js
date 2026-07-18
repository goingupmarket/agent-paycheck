import { buildX402Routes, getX402Settings } from "../src/server.js";

const settings = getX402Settings();
const routes = buildX402Routes({
  ...settings,
  payTo: settings.payTo || "0x0000000000000000000000000000000000000000"
});

console.log(
  JSON.stringify(
    {
      settings,
      routes
    },
    null,
    2
  )
);
