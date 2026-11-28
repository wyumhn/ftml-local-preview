// Screenshot + rendered-behaviour checks with Playwright (Chromium).
//
//   node scripts/shot.mjs <fullname> [--theme black-highlighter-theme] [--widths 1280,375]
//                         [--expand] [--out out]
//
// Writes out/<name>__<width>.png (and __<width>__expanded.png with --expand) plus
// out/<name>.report.json, and prints a summary. Starts the preview server if needed.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { ROOT, config } from "./lib/paths.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const fullname = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!fullname) {
  console.error("usage: node scripts/shot.mjs <fullname> [--theme X] [--widths 1280,375] [--expand]");
  process.exit(1);
}
const theme = opt("theme");
const widths = opt("widths", "1280,375").split(",").map(Number);
const outDir = join(ROOT, opt("out", "out"));
const expand = argv.includes("--expand");
const PORT = Number(process.env.PORT ?? config.port);
const base = `http://localhost:${PORT}`;
const label = `${fullname.replace(/[:/\\]/g, "_")}${theme ? `__${theme}` : ""}`;
mkdirSync(outDir, { recursive: true });

async function ensureServer() {
  try {
    await fetch(`${base}/`);
    return null;
  } catch {}
  const child = spawn(process.execPath, [join(ROOT, "scripts", "serve.mjs"), "--port", String(PORT)], {
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      await fetch(`${base}/`);
      return child;
    } catch {}
  }
  child.kill();
  throw new Error("preview server did not start");
}

const server = await ensureServer();
const browser = await chromium.launch();
const report = { page: fullname, theme: theme ?? null, viewports: [] };

try {
  for (const width of widths) {
    const mobile = width < 768;
    const context = await browser.newContext({
      viewport: { width, height: mobile ? 812 : 900 },
      deviceScaleFactor: 1,
      isMobile: mobile,
      hasTouch: mobile,
      locale: "ja-JP",
    });
    const page = await context.newPage();
    const issues = { consoleErrors: [], pageErrors: [], failedRequests: [] };
    page.on("console", (m) => m.type() === "error" && issues.consoleErrors.push(m.text()));
    page.on("pageerror", (e) => issues.pageErrors.push(String(e)));
    page.on("requestfailed", (r) => issues.failedRequests.push(`${r.failure()?.errorText} ${r.url()}`));
    page.on("response", (r) => r.status() >= 400 && issues.failedRequests.push(`${r.status()} ${r.url()}`));

    const q = new URLSearchParams({ nolive: "1", ...(theme ? { theme } : {}) });
    const res = await page.goto(`${base}/${fullname}?${q}`, { waitUntil: "load" });
    if (!res.ok()) throw new Error(`${res.status()} ${await res.text()}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);

    const layout = await page.evaluate((vw) => {
      const doc = document.documentElement;
      const overflowing = [...document.querySelectorAll("#page-content *")]
        .filter((el) => el.getBoundingClientRect().right > vw + 1)
        .slice(0, 8)
        .map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : ""} (right=${Math.round(el.getBoundingClientRect().right)})`);
      const brokenImages = [...document.images]
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.src);
      return {
        scrollWidth: doc.scrollWidth,
        horizontalOverflow: doc.scrollWidth > vw + 1,
        overflowingElements: overflowing,
        brokenImages,
        pageContentHeight: Math.round(document.querySelector("#page-content")?.getBoundingClientRect().height ?? 0),
      };
    }, width);

    const shot = join(outDir, `${label}__${width}.png`);
    await page.screenshot({ path: shot, fullPage: true });

    // Interaction checks: every tab switches its panel, every collapsible opens.
    const interactions = await page.evaluate(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 400));
      const visible = (el) => !!el && getComputedStyle(el).display !== "none" && el.getClientRects().length > 0;
      const out = { tabs: [], collapsibles: [] };
      for (const [vi, view] of [...document.querySelectorAll("#page-content .yui-navset")].entries()) {
        const links = [...view.querySelectorAll(":scope > .yui-nav > li > a")];
        const panels = [...view.querySelectorAll(":scope > .yui-content > div")];
        for (const [i, a] of links.entries()) {
          a.click();
          await wait();
          out.tabs.push({ view: vi, tab: a.textContent.trim(), ok: visible(panels[i]) && panels.filter(visible).length === 1 });
        }
        links[0]?.click();
      }
      for (const [i, block] of [...document.querySelectorAll("#page-content .collapsible-block")].entries()) {
        const link = block.querySelector(":scope > .collapsible-block-folded a.collapsible-block-link");
        link?.click();
        await wait();
        out.collapsibles.push({
          index: i,
          label: link?.textContent.trim() ?? null,
          ok: visible(block.querySelector(":scope > .collapsible-block-unfolded")),
        });
      }
      return out;
    });
    if (expand) await page.screenshot({ path: join(outDir, `${label}__${width}__expanded.png`), fullPage: true });

    const diagnostics = JSON.parse(
      (await page.locator("#wdpr-diagnostics").textContent()) || "[]",
    );
    report.viewports.push({ width, screenshot: shot, ...layout, interactions, diagnostics, ...issues });
    await context.close();
  }
} finally {
  await browser.close();
  server?.kill();
}

writeFileSync(join(outDir, `${label}.report.json`), JSON.stringify(report, null, 2));
for (const v of report.viewports) {
  const bad = (xs) => xs.filter((x) => !x.ok).length;
  console.log(`--- ${v.width}px  ${v.screenshot}`);
  console.log(`  overflow: ${v.horizontalOverflow ? `YES (scrollWidth ${v.scrollWidth})` : "no"}`);
  v.overflowingElements.forEach((e) => console.log(`    ${e}`));
  console.log(`  tabs: ${v.interactions.tabs.length} (${bad(v.interactions.tabs)} failed)  collapsibles: ${v.interactions.collapsibles.length} (${bad(v.interactions.collapsibles)} failed)`);
  console.log(`  diagnostics: ${v.diagnostics.length}  console errors: ${v.consoleErrors.length}  page errors: ${v.pageErrors.length}  failed requests: ${v.failedRequests.length}  broken images: ${v.brokenImages.length}`);
  [...v.diagnostics.map((d) => `diag ${d.severity} ${d.code}: ${d.message}`), ...v.pageErrors, ...v.consoleErrors, ...v.failedRequests, ...v.brokenImages]
    .slice(0, 15)
    .forEach((x) => console.log(`    ${x}`));
}
console.log(`report: ${join(outDir, `${label}.report.json`)}`);
