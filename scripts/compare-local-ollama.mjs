import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomBytes, createHmac } from "node:crypto";
import { chromium } from "/Users/begaiym/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs";
const root = process.cwd(),
  out = path.resolve("output/pdf/ollama-comparison-2026-10-17");
const models = [
  "qwen2.5:14b-instruct",
  "ministral-3:14b",
  "gemma4:12b",
  "qwen3:8b",
  "qwen3:14b",
];
const secret = randomBytes(40).toString("hex");
const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  for (const model of models) {
    const name = model.replaceAll(/[^a-zA-Z0-9.-]/g, "_");
    const log = fs.openSync(path.join(out, name + ".log"), "w");
    const server = spawn(
      process.execPath,
      [
        path.join(root, "node_modules/next/dist/bin/next"),
        "dev",
        "--webpack",
        "--hostname",
        "localhost",
        "--port",
        "3100",
        "--experimental-https",
        "--experimental-https-key",
        "/tmp/thesis-benchmark-key.pem",
        "--experimental-https-cert",
        "/tmp/thesis-benchmark-cert.pem",
      ],
      {
        cwd: path.join(root, "apps/frontend"),
        env: {
          ...process.env,
          BACKEND_MODE: "serverless",
          AI_PROVIDER: "ollama",
          AI_MODEL: model,
          OLLAMA_BASE_URL: "http://127.0.0.1:11434",
          OLLAMA_NUM_CTX: "32768",
          OPENAI_API_KEY: "",
          SESSION_SECRET: secret,
        },
        stdio: ["ignore", log, log],
        detached: true,
      },
    );
    let context;
    try {
      context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      let ready = false;
      for (let i = 0; i < 120; i++) {
        try {
          await page.goto("https://localhost:3100/login", { timeout: 2000 });
          ready = true;
          break;
        } catch {
          if (server.exitCode !== null) throw Error("Server exited");
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      if (!ready) throw Error("Server not ready");
      const payload = `${Math.floor(Date.now() / 1000) + 28800}.${randomBytes(24).toString("base64url")}`;
      await context.addCookies([
        {
          name: "__Host-app-session",
          value:
            payload +
            "." +
            createHmac("sha256", secret).update(payload).digest("base64url"),
          url: "https://localhost:3100",
          secure: true,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      await page.goto("https://localhost:3100/measurements/runner.html");
      await page
        .locator("#documents")
        .setInputFiles(
          "/Users/begaiym/Downloads/Test diplomky/zaverecna_prace (6).pdf",
        );
      const attempts = [];
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      for (const event of [
        "requestWillBeSent",
        "responseReceived",
        "loadingFinished",
        "loadingFailed",
      ])
        cdp.on("Network." + event, (e) => {
          if (
            event !== "requestWillBeSent" ||
            e.request.url.includes("/api/analyze")
          )
            attempts.push({ event: "Network." + event, ...e });
        });
      console.log("START " + model + " " + new Date().toISOString());
      const result = await page.evaluate(async () => {
        const { readMeasuredResponse } =
          await import("/measurements/client.js");
        const events = [];
        const body = new FormData();
        body.set("rules", "czu.pef.bakalarka");
        body.set("assignment", "");
        body.append("documents", document.querySelector("#documents").files[0]);
        const start = new Date().toISOString();
        const { response, text } = await readMeasuredResponse(
          () =>
            fetch("/api/analyze", {
              method: "POST",
              body,
              credentials: "same-origin",
              cache: "no-store",
            }),
          { mode: "serverless", phase: "measured", iteration: 0 },
          (e) => events.push(e),
        );
        return {
          startedAt: start,
          finishedAt: new Date().toISOString(),
          status: response.status,
          events,
          result: JSON.parse(text),
        };
      });
      fs.writeFileSync(
        path.join(out, name + ".json"),
        JSON.stringify(
          {
            model,
            numCtx: 32768,
            temperature: 0,
            think: "model default",
            profile: "czu.pef.bakalarka",
            assignment: "",
            ...result,
          },
          null,
          2,
        ),
      );
      fs.writeFileSync(
        path.join(out, name + "-browser-network.json"),
        JSON.stringify(attempts, null, 2),
      );
      console.log("DONE " + model + " HTTP " + result.status);
    } catch (e) {
      fs.writeFileSync(
        path.join(out, name + "-error.json"),
        JSON.stringify({ model, error: String(e) }),
      );
      console.log("ERROR " + model + " " + e);
    } finally {
      await context?.close();
      process.kill(-server.pid, "SIGTERM");
      await new Promise((r) => setTimeout(r, 2000));
      fs.closeSync(log);
    }
  }
} finally {
  await browser.close();
}
