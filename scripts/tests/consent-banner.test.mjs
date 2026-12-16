import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const indexHtml = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const consentJs = fs.readFileSync(path.join(root, "public/consent.js"), "utf8");
const appCss = fs.readFileSync(path.join(root, "public/styles/app-rebuild.css"), "utf8");

test("parental consent is rendered and styled by the active app bundle", () => {
  assert.match(indexHtml, /<link[^>]+href=["']\/styles\/app-rebuild\.css(?:\?[^"']*)?["']/i);
  assert.match(indexHtml, /<script[^>]+src=["']\/consent\.js["']/i);
  assert.match(consentJs, /className\s*=\s*["']consent-banner["']/);
  assert.match(consentJs, /className\s*=\s*["']consent-content["']/);
  assert.match(consentJs, /className\s*=\s*["']btn primary consent-btn["']/);
  assert.match(appCss, /\.consent-banner\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/s);
  assert.match(appCss, /\.consent-content\s*\{[^}]*width:\s*min\(100%/s);
  assert.match(appCss, /\.consent-btn\s*\{/);
});
