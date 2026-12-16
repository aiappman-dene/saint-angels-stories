import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const sourceRoot = path.resolve("public");
const targetRoot = path.resolve("android/app/src/main/assets/public");
const ignored = new Set(["runtime-config.js"]);

function files(root, prefix = "") {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) return files(root, relative);
    return [relative];
  });
}
function digest(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
if (!fs.existsSync(targetRoot)) throw new Error(`Missing Android asset directory: ${targetRoot}`);
const mismatches = [];
for (const relative of files(sourceRoot)) {
  if (ignored.has(path.basename(relative))) continue;
  const target = path.join(targetRoot, relative);
  if (!fs.existsSync(target) || digest(path.join(sourceRoot, relative)) !== digest(target)) mismatches.push(relative);
}
if (mismatches.length) throw new Error(`Android assets are out of sync:\n${mismatches.join("\n")}`);
console.log(`Android asset parity passed (${files(sourceRoot).length} public files checked).`);
