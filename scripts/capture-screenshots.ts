import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import path from "node:path";

const PORT = 5174;
const URL = `http://127.0.0.1:${PORT}`;

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at ${url} did not start in time`);
}

async function main(): Promise<void> {
  const server = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", String(PORT)], {
    stdio: "pipe",
  });

  try {
    await waitForServer(URL);
    const browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      args: ["--no-sandbox", "--disable-gpu"],
    });

    const errors: string[] = [];

    // 1. Desktop 1440x900
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto(URL, { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);

    // Screenshot 1: Hero + Live Proof Card
    await page.screenshot({ path: path.resolve("docs/01-hero-desktop.png"), fullPage: false });

    // Click live on-chain refusal test on the poisoned address
    const checkSection = page.locator("#check-heading");
    await checkSection.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: /Test on-chain refusal/i }).click();
    await page.getByText(/REFUSED on-chain by twincheck-guard/i).waitFor({ timeout: 15000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.resolve("docs/02-attack-refused-desktop.png"), fullPage: false });

    // Switch to real Ada Studio and simulate clean guarded_send
    await page.getByRole("button", { name: /Switch to real Ada Studio/i }).click();
    await page.getByRole("button", { name: /Simulate guarded_send on Soroban Testnet/i }).click();
    await page.getByText(/ALLOWED on-chain by twincheck-guard/i).waitFor({ timeout: 15000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.resolve("docs/03-trusted-allowed-desktop.png"), fullPage: false });

    // Scroll to Horizon history + dust flag
    await page.locator("#history-heading").scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.resolve("docs/04-history-dust-desktop.png"), fullPage: false });

    // 2. Mobile 390x844
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mCtx.newPage();
    await mPage.goto(URL, { waitUntil: "networkidle" });
    await mPage.waitForTimeout(1200);
    const overflow = await mPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    process.stdout.write(`Mobile 390px horizontal overflow: ${overflow}px\n`);
    await mPage.screenshot({ path: path.resolve("docs/05-mobile-390.png"), fullPage: false });

    await browser.close();

    if (errors.length > 0) {
      throw new Error(`Browser console errors:\n${errors.join("\n")}`);
    }
    if (overflow > 0) {
      throw new Error(`Horizontal overflow on 390px mobile: ${overflow}px`);
    }
    process.stdout.write("All 5 screenshots captured with 0 console errors and 0px mobile overflow.\n");
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
