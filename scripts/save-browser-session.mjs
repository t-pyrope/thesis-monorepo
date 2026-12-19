import fs from "node:fs";
import { pathToFileURL } from "node:url";
import readline from "node:readline/promises";
const [frontendOrigin, output, channel = "chrome"] = process.argv.slice(2);
if (!frontendOrigin || !output)
  throw new Error(
    "Usage: node scripts/save-browser-session.mjs FRONTEND_ORIGIN OUTPUT.storage-state.json [BROWSER_CHANNEL]",
  );
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE
    ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
    : "playwright"
);
const browser = await chromium.launch({ headless: false, channel });
const terminal = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(new URL("/login", frontendOrigin).href);
  await terminal.question(
    "Log in through the normal browser UI. After successful login, press Enter here to save the session. ",
  );
  fs.writeFileSync(output, JSON.stringify(await context.storageState()), {
    mode: 0o600,
  });
  console.log(`Session saved to ${output}`);
} finally {
  terminal.close();
  await browser.close();
}
