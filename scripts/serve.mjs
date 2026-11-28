// Local preview server.
//   node scripts/serve.mjs [--port 8787]
//   http://localhost:8787/                      page list
//   http://localhost:8787/<fullname>            render pages/<fullname>.ftml in the SCP-JP shell
//   http://localhost:8787/<fullname>?theme=black-highlighter-theme   prepend a theme include
//   ?nolive=1 disables auto reload (used by Playwright)
import { createServer } from "node:http";
import { readFileSync, readdirSync, watch, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, PAGES_DIR, WDPR_DIR, config } from "./lib/paths.mjs";
import { loadExt, rewriteCss } from "./lib/ext.mjs";
import { findPage, listPages } from "./lib/pages.mjs";
import { renderPage, buildDocument, htmlBlocks, codeBlock, includeSource } from "./lib/render.mjs";

const portArg = process.argv.indexOf("--port");
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : (process.env.PORT ?? config.port));

const runtimeJs = () => readFileSync(join(WDPR_DIR, "packages", "runtime", "dist", "index.js"));
const resizeJs = async () =>
  (await import(`file://${join(WDPR_DIR, "packages", "runtime", "dist", "html-block-script.js")}`))
    .HTML_BLOCK_RESIZE_SCRIPT;

const themes = () =>
  readdirSync(join(ROOT, "vendor", "scp-jp-files", "theme")).filter((t) =>
    existsSync(join(ROOT, "vendor", "scp-jp-files", "theme", t, "source.txt")),
  );

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function indexPage() {
  const pages = listPages();
  const rows = pages
    .map(
      (p) => `<tr><td><a href="/${p.fullname}">${esc(p.fullname)}</a></td><td>${esc(p.data.title)}</td>
<td>${esc(p.data.tags.join(" "))}</td>
<td><a href="/${p.fullname}?theme=black-highlighter-theme">+BHL</a></td></tr>`,
    )
    .join("\n");
  const state = existsSync(join(ROOT, ".cache", "sync-state.json"))
    ? JSON.parse(readFileSync(join(ROOT, ".cache", "sync-state.json"), "utf8"))
    : null;
  return `<!doctype html><meta charset="utf-8"><title>ftml-local-preview</title>
<style>body{font:14px system-ui,sans-serif;margin:2em;max-width:60em}td{padding:.2em .8em;border-bottom:1px solid #ddd}code{background:#eee;padding:0 .3em}</style>
<h1>ftml-local-preview — Wikidot ローカルプレビュー</h1>
<p>原稿は <code>pages/</code> に置きます（<code>pages/foo.ftml</code> → <code>/foo</code>、<code>pages/component/foo.ftml</code> → <code>/component:foo</code>）。保存すると自動で再読込されます。</p>
<p>テーマを付けて表示: <code>?theme=&lt;name&gt;</code>（SCP-JP/files の theme/ 以下: ${themes().length} 件）</p>
<table><tr><th>fullname</th><th>title</th><th>tags</th><th></th></tr>${rows || "<tr><td colspan=4>pages/ が空です</td></tr>"}</table>
<h2>同期状態</h2><pre>${esc(JSON.stringify(state, null, 2) ?? "未同期 (npm run sync)")}</pre>`;
}

const clients = new Set();
let reloadTimer;
watch(PAGES_DIR, { recursive: true }, () => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => clients.forEach((res) => res.write("data: reload\n\n")), 150);
});

function send(res, status, type, body) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = decodeURIComponent(url.pathname);
  try {
    if (path === "/") return send(res, 200, "text/html; charset=utf-8", indexPage());
    if (path === "/_events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (path === "/_wdpr/runtime.js") return send(res, 200, "text/javascript; charset=utf-8", runtimeJs());
    if (path === "/_wdpr/html-block-iframe.js") return send(res, 200, "text/javascript; charset=utf-8", await resizeJs());
    if (path.startsWith("/_html/")) {
      const content = htmlBlocks.get(path.slice(7));
      if (!content) return send(res, 404, "text/plain", "html block not found (re-render the page)");
      const script = `<script src="/_wdpr/html-block-iframe.js"></script>`;
      const html = /<body[\s>]/i.test(content)
        ? content.replace(/<\/body>/i, `${script}</body>`)
        : `<!DOCTYPE html><html><head><meta charset="utf-8"/></head><body>${content}${script}</body></html>`;
      return send(res, 200, "text/html; charset=utf-8", html);
    }
    if (path.startsWith("/_ext/")) {
      const rest = url.pathname.slice(6);
      const slash = rest.indexOf("/");
      // https://scp-jp.wikidot.com/<fullname>/code/<n>: serve from pages/ or SCP-JP/files
      // so drafts can @import their own [[code]] blocks; otherwise fall through to the real site.
      const code = rest.slice(0, slash) === config.site.domain && /^\/([^/]+)\/code\/(\d+)$/.exec(path.slice(6 + slash));
      if (code) {
        const block = codeBlock(code[1], Number(code[2]));
        if (block) {
          const css = block.type === "css" || block.type == null;
          const body = css ? rewriteCss(block.body, `https://${config.site.domain}/${code[1]}`) : block.body;
          return send(res, 200, `${css ? "text/css" : "text/plain"}; charset=utf-8`, body);
        }
        if (includeSource({ page: code[1] }) != null) return send(res, 404, "text/plain", "no such code block");
      }
      const asset = await loadExt(rest.slice(0, slash), rest.slice(slash) + url.search);
      if (!asset) return send(res, 404, "text/plain", "not found");
      res.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "max-age=60" });
      return res.end(asset.body);
    }
    if (path === "/favicon.ico") return send(res, 204, "text/plain", "");

    // Wikidot puts @URL values after the page name: /ranking/m_tags/scp/m_created_at/2024.06
    const name = path.slice(1).split("/")[0];
    const page = findPage(name);
    if (!page) return send(res, 404, "text/plain; charset=utf-8", `pages/ に ${name} がありません`);
    // wdpr does not URL-decode @URL values; Wikidot (PHP urldecode) turns %2b into "+"
    // and "+" into a space, so decode each segment the same way before handing it over.
    const urlPath = url.pathname
      .split("/")
      .map((s) => {
        try {
          return decodeURIComponent(s.replace(/\+/g, " "));
        } catch {
          return s;
        }
      })
      .join("/");
    const rendered = await renderPage(page, { theme: url.searchParams.get("theme") ?? undefined, urlPath });
    for (const d of rendered.diagnostics) {
      console.log(`[${page.fullname}] ${d.severity ?? ""} ${d.code ?? ""} ${d.message ?? ""}`);
    }
    const html = buildDocument(page, rendered, { live: !url.searchParams.has("nolive") });
    return send(res, 200, "text/html; charset=utf-8", html);
  } catch (e) {
    console.error(e);
    return send(res, 500, "text/plain; charset=utf-8", String(e?.stack ?? e));
  }
});

server.listen(PORT, () => console.log(`preview: http://localhost:${PORT}/`));
