import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const config = JSON.parse(readFileSync(join(ROOT, "config.json"), "utf8"));
export const PAGES_DIR = join(ROOT, "pages");
export const CACHE_DIR = join(ROOT, ".cache");
export const WDPR_DIR = join(ROOT, "vendor", "wdpr");
