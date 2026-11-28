// External assets (Wikidot cloudfront CSS, SCP-JP theme CSS, fonts...) are served
// through /_ext/<host>/<path>. Hosts listed in config.localMirrors come from the
// vendor/ clones; everything else is fetched once and cached under .cache/ext.
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, extname, join } from "node:path";
import { ROOT, CACHE_DIR, config } from "./paths.mjs";

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".gif": "image/gif",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".json": "application/json",
};

export function toProxyUrl(absolute) {
  const u = new URL(absolute);
  if (u.protocol !== "http:" && u.protocol !== "https:") return absolute;
  return `/_ext/${u.host}${u.pathname}${u.search}${u.hash}`;
}

function resolveRef(ref, baseUrl) {
  const trimmed = ref.trim();
  if (!trimmed || /^(data:|#|about:|javascript:)/i.test(trimmed)) return null;
  try {
    return toProxyUrl(new URL(trimmed, baseUrl).href);
  } catch {
    return null;
  }
}

// Rewrite url(...) and @import targets so they resolve against the original
// (remote) location of the stylesheet, then route them through /_ext/.
export function rewriteCss(css, baseUrl) {
  return css
    .replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (m, q, ref) => {
      const r = resolveRef(ref, baseUrl);
      return r ? `url("${r}")` : m;
    })
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, ref) => {
      const r = resolveRef(ref, baseUrl);
      return r ? `@import url("${r}")` : m;
    });
}

function typeOf(path, fallback) {
  return TYPES[extname(path).toLowerCase()] ?? fallback ?? "application/octet-stream";
}

function finish(body, type, originalUrl) {
  if (type.startsWith("text/css")) {
    return { body: Buffer.from(rewriteCss(body.toString("utf8"), originalUrl)), type };
  }
  return { body, type };
}

/** @returns {Promise<{body: Buffer, type: string} | null>} */
export async function loadExt(host, pathAndQuery) {
  const originalUrl = `https://${host}${pathAndQuery}`;
  const { pathname } = new URL(originalUrl);

  for (const [prefix, localDir] of Object.entries(config.localMirrors)) {
    if (!originalUrl.startsWith(prefix)) continue;
    const rel = decodeURIComponent(new URL(originalUrl).pathname.slice(new URL(prefix).pathname.length));
    const file = join(ROOT, localDir, rel);
    if (!file.startsWith(join(ROOT, localDir)) || !existsSync(file) || statSync(file).isDirectory()) {
      return null;
    }
    return finish(readFileSync(file), typeOf(file), originalUrl);
  }

  const key = createHash("sha1").update(originalUrl).digest("hex").slice(0, 12);
  const file = join(CACHE_DIR, "ext", host, `${key}${extname(pathname) || ".bin"}`);
  const meta = `${file}.type`;
  if (!existsSync(file)) {
    const res = await fetch(originalUrl, { headers: { "User-Agent": "Mozilla/5.0 ftml-local-preview" } });
    if (!res.ok) return null;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    writeFileSync(meta, res.headers.get("content-type") ?? typeOf(pathname));
  }
  const type = existsSync(meta) ? readFileSync(meta, "utf8") : typeOf(pathname);
  return finish(readFileSync(file), type, originalUrl);
}
