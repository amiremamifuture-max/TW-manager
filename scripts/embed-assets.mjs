// Build worker/embedded-assets.ts from dist/ (text files as UTF-8 strings, binary files as base64).
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

const projectDir = process.argv[2];
if (!projectDir) throw new Error("usage: node embed_assets.mjs <projectDir>");
const distDir = join(projectDir, "dist");
const outFile = join(projectDir, "worker", "embedded-assets.ts");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};
const TEXT_EXT = new Set([".html", ".js", ".mjs", ".css", ".svg", ".json", ".webmanifest"]);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const assets = {};
for (const file of walk(distDir)) {
  const rel = relative(distDir, file).split(sep).join("/");
  const ext = extname(file).toLowerCase();
  const type = TYPES[ext] || "application/octet-stream";
  const path = "/" + rel;
  if (TEXT_EXT.has(ext)) {
    assets[path] = { type, body: readFileSync(file, "utf8") };
  } else {
    assets[path] = { type, body: readFileSync(file).toString("base64"), encoding: "base64" };
  }
  if (rel === "index.html") assets["/"] = assets[path];
}

const lines = [
  "// Generated automatically from dist/ for direct deployment (do not edit by hand).",
  'export const EMBEDDED_ASSETS: Record<string, { type: string; body: string; encoding?: "base64" }> = {',
];
for (const [path, v] of Object.entries(assets)) {
  lines.push(`  ${JSON.stringify(path)}: { type: ${JSON.stringify(v.type)}, body: ${JSON.stringify(v.body)}${v.encoding ? ', encoding: "base64"' : ""} },`);
}
lines.push("};", "");
writeFileSync(outFile, lines.join("\n"), "utf8");
console.log(`embedded ${Object.keys(assets).length} assets -> ${outFile} (${(statSync(outFile).size / 1024).toFixed(1)} KiB)`);
