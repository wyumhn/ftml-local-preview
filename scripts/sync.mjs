// Pull upstream repos (wdpr, SCP-JP/files, Black-Highlighter), rebuild wdpr when it
// changed, and refresh the SCP-JP page shell captured from the live site.
//
//   node scripts/sync.mjs            # update everything
//   node scripts/sync.mjs --no-shell # skip fetching the live SCP-JP page shell
//   node scripts/sync.mjs --force    # rebuild wdpr even if nothing changed
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as cheerio from "cheerio";
import { ROOT, config } from "./lib/paths.mjs";

const args = new Set(process.argv.slice(2));
const VENDOR = join(ROOT, "vendor");
const CACHE = join(ROOT, ".cache");
mkdirSync(VENDOR, { recursive: true });
mkdirSync(CACHE, { recursive: true });

function git(cwd, ...a) {
  return execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function syncRepo(name, { url, branch }) {
  const dir = join(VENDOR, name);
  if (!existsSync(join(dir, ".git"))) {
    console.log(`[${name}] clone ${url} (${branch})`);
    execFileSync("git", ["clone", "--depth", "1", "-b", branch, url, dir], { stdio: "inherit" });
    return { before: null, after: git(dir, "rev-parse", "HEAD") };
  }
  const before = git(dir, "rev-parse", "HEAD");
  git(dir, "fetch", "--depth", "1", "origin", branch);
  // vendor/ is a read-only mirror: always match upstream exactly.
  git(dir, "reset", "--hard", "FETCH_HEAD");
  const after = git(dir, "rev-parse", "HEAD");
  console.log(`[${name}] ${before === after ? "up to date" : `${before.slice(0, 7)} -> ${after.slice(0, 7)}`}`);
  return { before, after };
}

// bun installed via npm puts bun.exe outside PATH on Windows; bunup's shim needs it.
function bunEnv() {
  const env = { ...process.env };
  try {
    const npmRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8", shell: true }).trim();
    const bunBin = join(npmRoot, "bun", "bin");
    if (existsSync(bunBin)) env.PATH = `${bunBin}${process.platform === "win32" ? ";" : ":"}${env.PATH}`;
  } catch {}
  return env;
}

function buildWdpr(changed) {
  const dir = join(VENDOR, "wdpr");
  const built = ["parser", "render", "runtime", "ast"].every((p) =>
    existsSync(join(dir, "packages", p, "dist", "index.js")),
  );
  if (!changed && built && !args.has("--force")) return;
  const env = bunEnv();
  const run = (cmd) => execFileSync(cmd, { cwd: dir, stdio: "inherit", shell: true, env });
  console.log("[wdpr] bun install");
  run("bun install");
  console.log("[wdpr] bun run build");
  run("bun run build");
}

// Capture the SCP-JP page chrome (header, top bar, side bar, footer) and the site-wide
// <style> blocks from a live page, with the article body replaced by placeholders.
async function syncShell() {
  const src = config.site.shellSourceUrl;
  const origin = new URL(src).origin;
  console.log(`[shell] fetch ${src}`);
  const res = await fetch(src);
  if (!res.ok) throw new Error(`shell fetch failed: ${res.status}`);
  const $ = cheerio.load(await res.text());

  const styles = $("head style")
    .map((_, el) => $(el).html())
    .get();

  const body = $("#skrollr-body");
  body.find("script, noscript, iframe, ins, [id^='nitro'], [class*='wad-'], #odialog-hovertips").remove();
  body.find("*").each((_, el) => {
    for (const attr of Object.keys(el.attribs ?? {})) {
      if (/^on/i.test(attr)) $(el).removeAttr(attr);
    }
    for (const attr of ["href", "src"]) {
      const v = $(el).attr(attr);
      if (v && v.startsWith("/") && !v.startsWith("//")) $(el).attr(attr, origin + v);
    }
  });
  body.find("#page-title").text("{{PAGE_TITLE}}");
  body.find("#page-content").text("{{PAGE_CONTENT}}");
  body.find(".page-tags span").text("{{PAGE_TAGS}}");
  body.find("#page-info").text("ページリビジョン: 0, 最終更新: (local preview)");
  body.find("#breadcrumbs").remove();

  const shell = {
    source: src,
    fetchedAt: new Date().toISOString(),
    styles,
    body: body.html(),
  };
  writeFileSync(join(CACHE, "shell.json"), JSON.stringify(shell, null, 2));
  console.log(`[shell] saved (${styles.length} head styles)`);
}

const state = { syncedAt: new Date().toISOString(), repos: {} };
for (const [name, repo] of Object.entries(config.repos)) {
  const r = syncRepo(name, repo);
  state.repos[name] = { branch: repo.branch, commit: r.after };
  if (repo.build) buildWdpr(r.before !== r.after);
}

if (!args.has("--no-shell")) {
  await syncShell();
  // Remote assets (cloudfront CSS, fonts...) are cached lazily; drop them so the next
  // render picks up whatever the live site references now.
  rmSync(join(CACHE, "ext"), { recursive: true, force: true });
}

writeFileSync(join(CACHE, "sync-state.json"), JSON.stringify(state, null, 2));
console.log("sync done");
