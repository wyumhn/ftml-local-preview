// Wikitext -> full SCP-JP-like HTML page, using the vendored wdpr build.
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, CACHE_DIR, WDPR_DIR, config } from "./paths.mjs";
import { findPage, listPages, splitFullname } from "./pages.mjs";
import { rewriteCss } from "./ext.mjs";

const dist = (pkg) => pathToFileURL(join(WDPR_DIR, "packages", pkg, "dist", "index.js")).href;
const { processWikitext, matchesListPagesSelectors, createSettings } = await import(dist("parser"));
const { renderWikitext } = await import(dist("render"));

const SITE = { title: "SCP財団", name: config.site.name, domain: config.site.domain };
const SITE_ORIGIN = `https://${config.site.domain}`;
const COMPAT_CSS = readFileSync(join(ROOT, "scripts", "compat.css"), "utf8");
const JA_MESSAGES =JSON.parse(readFileSync(join(ROOT, "scripts", "i18n", "ja.json"), "utf8"));

/** In-memory store for [[html]] block bodies, served at /_html/<hash>. */
export const htmlBlocks = new Map();

const ORDER = {
  created_at: (p) => +p.createdAt,
  updated_at: (p) => +p.updatedAt,
  title: (p) => p.title,
  fullname: (p) => p.fullname,
  name: (p) => p.name,
  rating: (p) => p.rating,
  votes: (p) => p.ratingVotes,
  comments: (p) => p.comments,
};

// Resolve [[include]] targets: local pages/ first, then SCP-JP/files
// (<category>/<name>/source.txt), so :scp-jp:theme:* and :scp-jp:component:* work.
export function includeSource({ site, page }) {
  const siteName = (site ?? config.site.name).toLowerCase();
  const fullname = page.toLowerCase().replace(/^:/, "").replace(/\s+/g, "-");
  if (siteName === config.site.name) {
    const local = findPage(fullname);
    if (local) return local.source;
  }
  const root = config.includeRoots[siteName];
  if (!root) return null;
  const { category, name } = splitFullname(fullname);
  const file = join(ROOT, root, category === "_default" ? "default" : category, name, "source.txt");
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

// Body of the n-th (1-based) [[code]] block of a page, as Wikidot serves it at
// /<fullname>/code/<n>. Returns null when the page or the block does not exist.
export function codeBlock(fullname, n) {
  const source = includeSource({ page: fullname });
  if (source == null) return null;
  const blocks = [...source.matchAll(/\[\[code(\s[^\]]*)?\]\][^\S\n]*\r?\n?([\s\S]*?)\r?\n?\[\[\/code\]\]/gi)];
  const block = blocks[n - 1];
  if (!block) return null;
  const type = /type\s*=\s*"?\s*([\w-]+)/i.exec(block[1] ?? "")?.[1]?.toLowerCase();
  return { body: block[2], type };
}

function compare(value, { op, value: want }) {
  return { "=": value === want, "<": value < want, ">": value > want, "<=": value <= want, ">=": value >= want }[op];
}

function matchesDate(date, sel) {
  if (!sel) return true;
  const d = new Date(date);
  switch (sel.type) {
    case "year":
      return d.getFullYear() === sel.year;
    case "month":
      return d.getFullYear() === sel.year && d.getMonth() + 1 === sel.month;
    case "relative": {
      const from = new Date();
      if (sel.unit === "day") from.setDate(from.getDate() - sel.count);
      if (sel.unit === "week") from.setDate(from.getDate() - sel.count * 7);
      if (sel.unit === "month") from.setMonth(from.getMonth() - sel.count);
      return d >= from;
    }
    case "comparison": {
      const t = new Date(sel.date.replace(/\./g, "-"));
      return compare(+d, { op: sel.op, value: +t });
    }
    default:
      return true;
  }
}

// wdpr leaves a bare `@URL` (no `|default`) unresolved when the URL has no value for it,
// so it reaches us as the literal tag "@URL". Wikidot treats it as "not set": drop it.
function dropUnresolvedUrlTags(tags) {
  if (!tags) return tags;
  const strip = (xs) => xs?.filter((t) => !t.startsWith("@URL"));
  const out = { ...tags, all: strip(tags.all), any: strip(tags.any), none: strip(tags.none) };
  return out.all?.length || out.any?.length || out.none?.length || out.special ? out : undefined;
}

function listPagesData(rawQuery, current) {
  const query = { ...rawQuery, tags: dropUnresolvedUrlTags(rawQuery.tags) };
  if (query.limit === 0) return { pages: [], totalCount: 0, site: SITE };
  let pages = listPages().map((p) => p.data);
  if (query.range === ".") pages = pages.filter((p) => p.fullname === current.fullname);
  if (query.name) pages = pages.filter((p) => p.name === query.name);
  pages = pages.filter(
    (p) =>
      matchesListPagesSelectors(p, query, current) &&
      (!query.rating || compare(p.rating, query.rating)) &&
      (!query.votes || compare(p.ratingVotes, query.votes)) &&
      matchesDate(p.createdAt, query.createdAt) &&
      matchesDate(p.updatedAt, query.updatedAt) &&
      (!query.createdBy || p.createdBy?.name === query.createdBy),
  );
  const key = ORDER[query.order?.field] ?? ORDER.created_at;
  const dir = query.order?.direction === "asc" ? 1 : -1;
  pages.sort((a, b) => (key(a) > key(b) ? dir : key(a) < key(b) ? -dir : 0));
  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.min(query.limit ?? 20, query.perPage ?? 20, 250);
  return {
    pages: pages.slice(offset, limit < 0 ? undefined : offset + limit),
    totalCount: pages.length,
    site: SITE,
  };
}

/**
 * @param {{fullname: string, source: string, data: object}} page
 * @param {{theme?: string, urlPath?: string}} opts theme: SCP-JP theme name to include, e.g.
 *   "black-highlighter-theme"; urlPath: request path carrying @URL values, e.g. "/ranking/m_tags/scp"
 */
export async function renderPage(page, opts = {}) {
  const tags = [...page.data.tags, ...page.data.hiddenTags];
  const source = opts.theme ? `[[include :scp-jp:theme:${opts.theme}]]\n${page.source}` : page.source;
  const { category } = splitFullname(page.fullname);
  const ctx = {
    fullName: page.fullname,
    unixName: page.data.name,
    tags,
    urlPath: opts.urlPath ?? `/${page.fullname}`,
    site: config.site.name,
    domain: config.site.domain,
  };
  const document = await processWikitext(source, {
    page: ctx,
    settings: { ...createSettings("page"), allowStyleElements: true },
    dataProvider: {
      fetchInclude: async (ref) => includeSource(ref),
      // Read-only widget showing the front matter rating (votes are not stored).
      fetchRatings: async (refs) =>
        refs.map((ref) => ({
          ref,
          label: "評価",
          allowedVotes: [1, -1],
          canVote: true,
          canCancel: true,
          currentVote: null,
          aggregate: { points: page.data.rating, votes: page.data.ratingVotes, percent: 0 },
        })),
      fetchListPages: async (query) =>
        listPagesData(query, { fullname: page.fullname, category, tags }),
    },
  });
  const rendered = await renderWikitext(document, {
    styleMode: "separate",
    i18n: { locale: "ja", messages: JA_MESSAGES },
    resolvers: {
      user: (name) => ({ name, url: `${SITE_ORIGIN}/user:info/${name}` }),
      resolvePageExistence: async (names) =>
        new Set(names.filter((n) => findPage(n.toLowerCase().replace(/\s+/g, "-")))),
      resolveHtmlBlockUrl: async ({ content }) => {
        const hash = createHash("sha1").update(content).digest("hex").slice(0, 16);
        htmlBlocks.set(hash, content);
        return `/_html/${hash}`;
      },
    },
    htmlBlockSandbox: null,
    embedAllowlist: null,
  });
  return {
    html: rendered.html,
    styles: rendered.styles.map((css) => rewriteCss(css, `${SITE_ORIGIN}/${page.fullname}`)),
    diagnostics: [...document.diagnostics, ...(rendered.diagnostics ?? [])],
  };
}

function loadShell() {
  const file = join(CACHE_DIR, "shell.json");
  if (!existsSync(file)) throw new Error("No .cache/shell.json. Run `npm run sync` first.");
  return JSON.parse(readFileSync(file, "utf8"));
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Wrap rendered content in the captured SCP-JP shell. */
export function buildDocument(page, rendered, { live = true } = {}) {
  const shell = loadShell();
  const shellCss = shell.styles.map((css) => rewriteCss(css, shell.source));
  const tagsHtml = page.data.tags
    .map((t) => `<a href="${SITE_ORIGIN}/system:page-tags/tag/${encodeURIComponent(t)}#pages">${esc(t)}</a>`)
    .join("");
  const body = shell.body
    .replace("{{PAGE_TITLE}}", esc(page.data.title))
    .replace("{{PAGE_TAGS}}", tagsHtml)
    .replace("{{PAGE_CONTENT}}", () => rendered.html);
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0,minimum-scale=1.0"/>
<title>${esc(page.data.title)} - SCP財団 (local preview)</title>
${shellCss.map((css, i) => `<style${i === 0 ? ' id="internal-style"' : ""}>${css}</style>`).join("\n")}
${rendered.styles.map((css) => `<style data-wdpr-page-style>${css}</style>`).join("\n")}
<style data-preview-compat>${COMPAT_CSS}</style>
<script type="application/json" id="wdpr-diagnostics">${JSON.stringify(rendered.diagnostics).replace(/</g, "\\u003c")}</script>
</head>
<body id="html-body">
<div id="skrollr-body">${body}</div>
<script type="module">
import { initWdprRuntime } from "/_wdpr/runtime.js";
window.__wdprRuntime = initWdprRuntime({ root: document.body });
</script>
${live ? `<script>new EventSource("/_events").onmessage = () => location.reload();</script>` : ""}
</body>
</html>`;
}
