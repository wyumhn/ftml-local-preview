// Local draft pages live under pages/. File path -> Wikidot fullname:
//   pages/scp-xxx-jp.ftml          -> scp-xxx-jp
//   pages/component/foo.ftml       -> component:foo
// An optional front matter block sets metadata used by the shell, [[iftags]] and ListPages:
//   ---
//   title: SCP-XXX-JP - 何か
//   tags: scp jp euclid
//   rating: 25
//   author: someone
//   created_at: 2026-01-01
//   ---
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { PAGES_DIR } from "./paths.mjs";

const EXTS = new Set([".ftml", ".txt", ".wikidot", ".wd"]);

function parseFrontMatter(text) {
  const m = text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, source: text.replace(/^﻿/, "") };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*([\w-]+)\s*:\s*(.*)$/);
    if (kv) meta[kv[1].toLowerCase()] = kv[2].trim();
  }
  return { meta, source: text.slice(m[0].length) };
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : EXTS.has(extname(name).toLowerCase()) ? [p] : [];
  });
}

function toFullname(file) {
  const rel = relative(PAGES_DIR, file).replace(/\\/g, "/").replace(/\.[^.]+$/, "");
  const parts = rel.toLowerCase().split("/");
  return parts.length > 1 ? `${parts.slice(0, -1).join("-")}:${parts.at(-1)}` : parts[0];
}

export function splitFullname(fullname) {
  const i = fullname.indexOf(":");
  return i < 0
    ? { category: "_default", name: fullname }
    : { category: fullname.slice(0, i), name: fullname.slice(i + 1) };
}

function user(name) {
  return { id: 1, name, unixName: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") };
}

export function loadPage(file) {
  const raw = readFileSync(file, "utf8");
  const { meta, source } = parseFrontMatter(raw);
  const fullname = toFullname(file);
  const { category, name } = splitFullname(fullname);
  const allTags = (meta.tags ?? "").replace(/[[\],]/g, " ").split(/\s+/).filter(Boolean);
  const mtime = statSync(file).mtime;
  const author = meta.author || "local-user";
  return {
    file,
    fullname,
    source,
    meta,
    data: {
      name,
      category,
      fullname,
      title: meta.title || name,
      createdAt: meta.created_at ? new Date(meta.created_at) : mtime,
      createdBy: user(author),
      updatedAt: meta.updated_at ? new Date(meta.updated_at) : mtime,
      updatedBy: user(author),
      tags: allTags.filter((t) => !t.startsWith("_")),
      hiddenTags: allTags.filter((t) => t.startsWith("_")),
      children: 0,
      comments: Number(meta.comments ?? 0),
      rating: Number(meta.rating ?? 0),
      ratingVotes: Number(meta.votes ?? Math.abs(Number(meta.rating ?? 0))),
      revisions: 1,
      content: source,
    },
  };
}

export function listPages() {
  return walk(PAGES_DIR).map(loadPage);
}

export function findPage(fullname) {
  const want = fullname.toLowerCase();
  return listPages().find((p) => p.fullname === want) ?? null;
}
