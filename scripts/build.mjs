import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length) : "all";

fs.mkdirSync(distDir, { recursive: true });

async function buildServer() {
  console.log("Building MCP server -> dist/mcp-server.cjs");
  await esbuild.build({
    entryPoints: [path.join(rootDir, "src", "mcp-server.ts")],
    bundle: true,
    platform: "node",
    target: "node20",
    format: "cjs",
    outfile: path.join(distDir, "mcp-server.cjs"),
    sourcemap: false,
    logLevel: "info",
    external: ["bufferutil", "utf-8-validate"],
    define: {
      "import.meta.url": "__importMetaUrl",
    },
    banner: {
      js: `const __importMetaUrl = require("node:url").pathToFileURL(__filename).href;`,
    },
  });
}

async function buildCli() {
  console.log("Building CLI -> dist/cli.cjs");
  await esbuild.build({
    entryPoints: [path.join(rootDir, "src", "cli.ts")],
    bundle: true,
    platform: "node",
    target: "node20",
    format: "cjs",
    outfile: path.join(distDir, "cli.cjs"),
    sourcemap: false,
    logLevel: "info",
    external: ["bufferutil", "utf-8-validate"],
    define: {
      "import.meta.url": "__importMetaUrl",
    },
    banner: {
      js: `const __importMetaUrl = require("node:url").pathToFileURL(__filename).href;`,
    },
  });
}

async function buildUi() {
  console.log("Building MCP App UI -> dist/ui/app.html");
  const uiDistDir = path.join(distDir, "ui");
  fs.mkdirSync(uiDistDir, { recursive: true });

  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, "ui", "src", "app.ts")],
    bundle: true,
    platform: "browser",
    target: "es2020",
    format: "iife",
    minify: true,
    charset: "utf8",
    write: false,
    logLevel: "info",
  });

  const jsCode = result.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
  const template = fs.readFileSync(path.join(rootDir, "ui", "index.html"), "utf-8");
  const html = template.replace(
    "<!-- __INLINE_SCRIPT__ -->",
    () => `<script>${jsCode}</script>`,
  );

  fs.writeFileSync(path.join(uiDistDir, "app.html"), html, "utf-8");
  console.log(`Built dist/ui/app.html (${Math.round(Buffer.byteLength(html) / 1024)} KB)`);
}

async function main() {
  if (only === "all" || only === "server") await buildServer();
  if (only === "all" || only === "cli") await buildCli();
  if (only === "all" || only === "ui") await buildUi();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
