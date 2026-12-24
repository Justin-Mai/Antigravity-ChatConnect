import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const assetsDir = path.join(rootDir, "plugin-assets");
const distDir = path.join(rootDir, "dist");

const targetDir =
  process.argv[2] ||
  path.join(os.homedir(), ".gemini", "config", "plugins", "Antigravity-ChatConnect");

if (!fs.existsSync(distDir)) {
  console.error("dist/ directory not found. Run `npm run build` first.");
  process.exit(1);
}

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

fs.mkdirSync(targetDir, { recursive: true });

// Remove previous dist/ and plugin subdirs to avoid stale files (preserve user data in PLUGIN_DATA)
for (const sub of ["dist", "assets", "skills", "rules"]) {
  const p = path.join(targetDir, sub);
  if (fs.existsSync(p)) {
    fs.rmSync(p, { recursive: true, force: true });
  }
}

copyRecursive(assetsDir, targetDir);
copyRecursive(distDir, path.join(targetDir, "dist"));
const rootReadme = path.join(rootDir, "README.md");
if (fs.existsSync(rootReadme)) {
  fs.copyFileSync(rootReadme, path.join(targetDir, "README.md"));
}

console.log(`Installed Antigravity-ChatConnect plugin to: ${targetDir}`);
