import { chromium } from "../../../.tools/node_modules/playwright-core/index.mjs";
import fs from "node:fs";
import path from "node:path";
const browser = await chromium.connectOverCDP(
  process.env.CDP || "http://127.0.0.1:9339",
);
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("PAGEERROR " + e.message));
page.on("console", (m) => {
  const t = m.text();
  if (
    m.type() === "error" &&
    !/constant_folding|VerifyEachNodeIsAssignedToAnEp|Failed to load resource/.test(
      t,
    )
  )
    errors.push(t.slice(0, 240));
});
async function chooseLocal() {
  const local = page.getByRole("button", { name: "本地 AI", exact: true });
  for (let i = 0; i < 30; i++) {
    await local.click().catch(() => {});
    if ((await local.getAttribute("aria-pressed").catch(() => null)) === "true")
      return;
    await page.waitForTimeout(200);
  }
  throw new Error("local engine not selected");
}
async function expandDiagnostics() {
  const d = page.locator("details");
  if (!(await d.count())) return "(no diagnostics)";
  await d.first().locator("summary").click();
  return (await d.first().innerText()).replace(/\s+/g, " ");
}
async function runModel(id, imagePath) {
  await page.getByLabel("本地模型").selectOption(id);
  await page
    .locator("input[type=file]")
    .waitFor({ state: "attached", timeout: 30000 });
  const t0 = Date.now();
  await page.locator("input[type=file]").setInputFiles(imagePath);
  await page.waitForFunction(
    () =>
      document.body.innerText.includes("下载结果") ||
      document.body.innerText.includes("处理失败"),
    null,
    { timeout: 300000, polling: 250 },
  );
  const elapsed = Date.now() - t0;
  const body = await page.locator("body").innerText();
  if (body.includes("处理失败")) {
    console.log("FAIL", id, elapsed, body.slice(0, 800));
    await page.screenshot({
      path: path.resolve("qa/results/p2-" + id + "-fail.png"),
      fullPage: false,
    });
    throw new Error(id + " failed");
  }
  const diag = await expandDiagnostics();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "下载结果" }).click(),
  ]);
  const out = path.resolve("qa/results/p2-" + id + ".png");
  await download.saveAs(out);
  console.log(
    "MODEL",
    id,
    "elapsed",
    elapsed,
    "ms",
    "bytes",
    fs.statSync(out).size,
  );
  console.log("DIAG", diag);
}
await page.goto("http://127.0.0.1:3100", { waitUntil: "load", timeout: 60000 });
await page.waitForTimeout(1800);
await chooseLocal();
const jobs = [
  ["birefnet-lite-512", path.resolve("qa/fixtures/sample-a.png")],
  [
    "birefnet-lite-2k",
    path.resolve("qa/model-research/images/general-16x9-3200.jpg"),
  ],
  [
    "isnet-general",
    path.resolve("qa/model-research/images/general-pexels-1108099-w3200.jpg"),
  ],
  [
    "modnet-portrait",
    path.resolve("qa/model-research/images/portrait-pexels-5965592-w1600.jpg"),
  ],
];
for (const [id, image] of jobs) {
  if (await page.getByRole("button", { name: "选择其他图片" }).count()) {
    await page.getByRole("button", { name: "选择其他图片" }).click();
    await page
      .locator("input[type=file]")
      .waitFor({ state: "attached", timeout: 30000 });
  }
  await runModel(id, image);
}
console.log(
  "CACHE",
  JSON.stringify(
    await page.evaluate(async () => {
      const out = {};
      for (const n of await caches.keys()) {
        const c = await caches.open(n);
        out[n] = (await c.keys()).map(
          (k) => k.url.split("/__remove-bg-assets/")[1],
        );
      }
      return out;
    }),
    null,
    2,
  ),
);
console.log("ERRORS", errors.length, errors.slice(0, 8));
await page.screenshot({ path: "qa/results/p2-models.png", fullPage: false });
await context.close();
process.exit(0);
