// Baut die GitHub-Pages-Version des Spiels nach _site/ (siehe .github/workflows/pages.yml).
// Aufruf vom Repo-Ordner aus:  node app/pages/build.mjs
// 1. app/public nach _site kopieren
// 2. Browser-Spielserver (pages/runtime.js) nach _site/hf-runtime.js bündeln
// 3. hf-runtime.js in jede HTML-Seite vor allen anderen Skripten einbinden
// 4. Absolute Pfade ("/assets/…") relativ machen, weil die Seite unter /<repo>/ liegt
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const root = process.cwd();
const app = resolve(root, "app");
const site = resolve(root, "_site");

rmSync(site, { recursive: true, force: true });
cpSync(resolve(app, "public"), site, { recursive: true });
if (!existsSync(join(site, "logic.js"))) cpSync(resolve(app, "src/logic.js"), join(site, "logic.js"));

execFileSync(
  "npx",
  [
    "--yes",
    "esbuild@0.25.0",
    "app/pages/runtime.js",
    "--bundle",
    "--format=iife",
    "--platform=browser",
    "--target=es2020",
    "--alias:cloudflare:workers=./app/pages/cf-shim.js",
    "--inject:./app/pages/web-shim.js",
    "--outfile=_site/hf-runtime.js",
    "--log-level=warning",
  ],
  { cwd: root, stdio: "inherit" },
);

const top = readdirSync(site).filter((n) => n !== "hf-runtime.js");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const names = top.map(esc).join("|");
const absolute = new RegExp("([\"'`(=,\\s])/(" + names + ")(?=[/\"'`?#)\\s]|$)", "g");
const TEXT = new Set([".html", ".css", ".js", ".mjs", ".json", ".webmanifest", ".svg", ".txt", ".xml"]);

function walk(dir, depth) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) walk(file, depth + 1);
    else if (TEXT.has(extname(name)) && name !== "hf-runtime.js") fix(file, depth);
  }
}

function fix(file, depth) {
  const atRoot = depth === 0;
  // CSS-Pfade gelten relativ zur CSS-Datei, alle anderen relativ zur Seite.
  const prefix = extname(file) === ".css" && depth > 0 ? "../".repeat(depth) : "./";
  let text = readFileSync(file, "utf8");
  const before = text;
  if (names) text = text.replace(absolute, (_, a, b) => a + prefix + b);
  if (extname(file) === ".html") {
    text = text.replace(/((?:href|src|action)=["'])\/(["'])/g, "$1./$2");
    if (atRoot && !text.includes("hf-runtime.js")) {
      const tag = '<script src="hf-runtime.js"></script>';
      if (/<head[^>]*>/i.test(text)) text = text.replace(/<head[^>]*>/i, (m) => m + tag);
      else text = tag + text;
    }
  }
  if (text !== before) writeFileSync(file, text);
}

walk(site, 0);
writeFileSync(join(site, ".nojekyll"), "");
console.log("GitHub-Pages-Version gebaut: _site/");
