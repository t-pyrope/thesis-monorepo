// Run against a local built frontend with SESSION_SECRET set to this test-only value.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { createSession } from "../../packages/backend-common/dist/session.js";
const { chromium } = await import(
  pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
);
process.env.SESSION_SECRET =
  "fixture-only-secret-at-least-thirty-two-characters";
const origin = process.env.TEST_FRONTEND_ORIGIN ?? "http://localhost:3219";
const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const context = await browser.newContext();
  await context.addCookies([
    {
      name: "__Host-app-session",
      value: createSession(),
      domain: new URL(origin).hostname,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  const errors = [];
  let acceptRetry = true;
  page.on("dialog", async (dialog) => {
    assert.match(dialog.message(), /повтор|Повтор/);
    assert.match(dialog.message(), /расход/);
    if (acceptRetry) await dialog.accept();
    else await dialog.dismiss();
  });
  const analyses = [];
  let disconnectSecond = false;
  page.on("pageerror", (error) => errors.push(error.message));
  let releaseThird;
  const thirdGate = new Promise((resolve) => {
    releaseThird = resolve;
  });
  const docs = new Map();
  let n = 0,
    secondFails = true;
  await page.route("**/api/documents/prepare", async (route) => {
    const { name } = route.request().postDataJSON();
    const analysisId = crypto.randomUUID();
    docs.set(analysisId, name);
    n++;
    await route.fulfill({
      json: {
        analysisId,
        ticket: analysisId,
        uploadUrl: `${origin}/fixture-upload/${analysisId}`,
      },
    });
  });
  let releaseUpload;
  let holdFirstUpload = true;
  const uploadGate = new Promise((resolve) => {
    releaseUpload = resolve;
  });
  await page.route("**/fixture-upload/*", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    if (docs.get(id) === "first.pdf" && holdFirstUpload) {
      holdFirstUpload = false;
      await uploadGate;
    }
    await route.fulfill({ json: {} });
  });
  await page.route("**/api/analyze", async (route) => {
    const ticket = route
      .request()
      .postData()
      .match(/name="ticket"\r\n\r\n([^\r]+)/)[1];
    const name = docs.get(ticket);
    analyses.push(name);
    if (name === "second.pdf" && disconnectSecond) {
      disconnectSecond = false;
      await route.abort("connectionreset");
      return;
    }
    if (name === "third.pdf") await thirdGate;
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (name === "second.pdf" && secondFails) {
      secondFails = false;
      await route.fulfill({ status: 500, json: { error: "Fixture failure" } });
      return;
    }
    await route.fulfill({
      json: {
        [name]: {
          pdf: {
            pageSize: {
              valid: true,
              message: "Legacy duplicate must stay hidden",
            },
            checks: [
              {
                ruleId: "fixture.page",
                engine: "page_size",
                description: "Configured PDF layout",
                severity: "error",
                legacyKey: "pageSize",
                status: "passed",
                valid: true,
                message: "PDF layout checked",
              },
            ],
          },
          ai: {
            summary: `Ready ${name}`,
            violations: [],
            impossibleToDetermine: [],
            questions: [],
          },
        },
      },
    });
  });
  await page.goto(origin);
  await page.getByRole("button", { name: "Zobrazit pravidla" }).click();
  await page.getByText("Kontroly vlastností PDF", { exact: true }).waitFor();
  await page.getByText("Textové kontroly AI", { exact: true }).waitFor();
  await page.getByText("Neověřované požadavky", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Zavřít", exact: true }).click();
  await page.locator("input[type=file]").setInputFiles(
    ["first.pdf", "second.pdf", "third.pdf"].map((name) => ({
      name,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF"),
    })),
  );
  assert.equal(await page.getByRole("progressbar").count(), 0);
  assert.equal(
    await page.getByRole("button", { name: "Začít analýzu" }).isEnabled(),
    true,
  );
  await page.getByRole("button", { name: "Začít analýzu" }).click();
  await page
    .getByRole("progressbar", {
      name: "first.pdf: Nahrávání do úložiště",
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page
      .getByRole("img", { name: "first.pdf: Nahráno do úložiště", exact: true })
      .count(),
    0,
  );
  assert.equal(analyses.length, 0);
  releaseUpload();
  assert.equal(
    await page.getByRole("button", { name: "Začít analýzu" }).isDisabled(),
    true,
  );
  await page.getByText("Ready first.pdf", { exact: true }).waitFor();
  await page
    .getByRole("img", { name: "first.pdf: Nahráno do úložiště", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("progressbar", { name: /^first\.pdf:/ }).count(),
    0,
  );
  await page.getByRole("progressbar", { name: /^third\.pdf:/ }).waitFor();
  await page.screenshot({
    path: "/tmp/thesis-analysis-loading.png",
    fullPage: true,
  });
  await page.getByText("PDF layout checked", { exact: true }).first().waitFor();
  assert.equal(
    await page
      .getByText("Legacy duplicate must stay hidden", { exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: "Začít analýzu" }).isDisabled(),
    true,
  );
  releaseThird();
  await page.getByText("Ready third.pdf", { exact: true }).waitFor();
  await page
    .getByRole("img", { name: "second.pdf: Nahráno do úložiště", exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole("img", { name: "second.pdf: Nahrání selhalo", exact: true })
      .count(),
    0,
  );
  assert.equal(await page.getByRole("progressbar").count(), 0);
  assert.match(
    await page.getByRole("status").innerText(),
    /Dokončeno: 2.*Chyby: 1/,
  );
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  await page.getByText("Ready second.pdf", { exact: true }).waitFor();
  assert.equal(n, 3); // Reuses uploaded PDF for manual analysis retry.
  assert.match(
    await page.getByRole("status").innerText(),
    /Dokončeno: 3.*Chyby: 0/,
  );
  // A separate batch loses the second response: preserve first result, stop third analysis.
  await page.reload();
  disconnectSecond = true;
  const before = analyses.length;
  await page.locator("input[type=file]").setInputFiles(
    ["first.pdf", "second.pdf", "third.pdf"].map((name) => ({
      name,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF"),
    })),
  );
  await page.getByRole("button", { name: "Začít analýzu" }).click();
  await page
    .getByText(
      "Не удалось получить результат. Серверная обработка могла продолжиться",
      { exact: true },
    )
    .waitFor();
  assert.deepEqual(analyses.slice(before), ["first.pdf", "second.pdf"]);
  assert.equal(
    await page.getByText("Ready first.pdf", { exact: true }).isVisible(),
    true,
  );
  assert.equal(
    await page.getByRole("button", { name: "Začít analýzu" }).isDisabled(),
    true,
  );
  assert.match(
    await page.getByRole("status").innerText(),
    /Dokončeno: 1.*Chyby: 0.*Исход неизвестен: 1/,
  );
  acceptRetry = false;
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  assert.equal(analyses.length, before + 2);
  acceptRetry = true;
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  await page.getByText("Ready second.pdf", { exact: true }).waitFor();
  assert.equal(analyses.length, before + 3); // No automatic resubmission or automatic continuation after retry.
  await page
    .getByRole("button", { name: "Pokračovat ve zbývajících dokumentech" })
    .click();
  await page.getByText("Ready third.pdf", { exact: true }).waitFor();
  assert.match(
    await page.getByRole("status").innerText(),
    /Dokončeno: 3.*Chyby: 0/,
  );
  await page.reload();
  await page.route("**/fixture-upload/*", (route) =>
    route.fulfill({ status: 500, json: { error: "Upload fixture failed" } }),
  );
  await page
    .locator('input[type="file"]')
    .setInputFiles([
      {
        name: "upload-failed.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF"),
      },
    ]);
  const analysesBeforeUploadFailure = analyses.length;
  await page.getByRole("button", { name: "Začít analýzu" }).click();
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "upload-failed.pdf: Nahrání selhalo" })
    .waitFor();
  const failedCard = page
    .locator(".MuiPaper-root")
    .filter({ has: page.getByRole("button", { name: "Zkusit znovu" }) });
  assert.equal(
    await failedCard.getByText("Nahrání selhalo", { exact: true }).count(),
    0,
  );
  assert.equal(await failedCard.getByRole("alert").count(), 0);
  assert.equal(await failedCard.getByRole("img").count(), 0);
  assert.equal(analyses.length, analysesBeforeUploadFailure);
  assert.deepEqual(errors, []);
  await page.screenshot({
    path: "/tmp/thesis-main-form-flow.png",
    fullPage: true,
  });
  console.log(
    "PASS real MainForm: incremental results, active batch guard, per-document failure/retry, counters, unknown outcome stops queue and preserves results, manual retry requires cost warning; no paid API.",
  );
} finally {
  await browser.close();
}
