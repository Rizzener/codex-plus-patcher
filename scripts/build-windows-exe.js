const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const esbuild = require("esbuild");

if (process.platform !== "win32") throw new Error("Build the Windows executable on Windows");
const root = path.resolve(__dirname, "..");
const outputIndex = process.argv.indexOf("--output");
if (outputIndex >= 0 && (process.argv[outputIndex + 1] == null || process.argv[outputIndex + 1].startsWith("--"))) {
  throw new Error("--output requires an executable path under work/");
}
const output = outputIndex < 0
  ? path.join(root, "work", "codex-plus-patcher.exe")
  : path.resolve(root, process.argv[outputIndex + 1]);
const workRoot = path.join(root, "work");
const relativeOutput = path.relative(workRoot, output);
if (!relativeOutput || relativeOutput === ".." || relativeOutput.startsWith(".." + path.sep) || path.isAbsolute(relativeOutput) ||
    path.extname(output).toLowerCase() !== ".exe") {
  throw new Error("--output requires an executable path under work/");
}
const build = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-build-"));
try {
  const assets = {};
  for (const file of ["runtime.js", "api/index.js", "api/diagnostics.js", "api/settings.js",
    "api/patches.js", "api/commands.js", "api/styles.js", "api/models.js", "api/notifications.js",
    "host/windowsModels.js", "host/pluginConfig.cjs", "host/windowsDevtools.cjs",
    "host/windowsSettings.js", "host/windowsAccounts.js", "host/windowsAccountsMain.cjs", "host/windowsAccountStore.cjs", "host/windowsAccountUsage.cjs"]) {
    assets[file] = fs.readFileSync(path.join(root, "src/runtime", file), "base64");
  }
  const entry = path.join(build, "entry.cjs");
  fs.writeFileSync(entry, `const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const assets = ${JSON.stringify(assets)};
const hash = crypto.createHash("sha256").update(JSON.stringify(assets)).digest("hex").slice(0, 16);
const runtime = path.join(os.tmpdir(), "codex-plus-runtime-" + hash);
for (const [file, data] of Object.entries(assets)) {
  const target = path.join(runtime, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.from(data, "base64"));
}
globalThis.__codexPlusRuntimeRoot = runtime;
require(${JSON.stringify(path.join(root, "src/windows-launcher.js"))});
`);
  const bundle = path.join(build, "bundle.cjs");
  esbuild.buildSync({ entryPoints: [entry], outfile: bundle, bundle: true, platform: "node", format: "cjs" });
  const blob = path.join(build, "sea.blob");
  const config = path.join(build, "sea.json");
  fs.writeFileSync(config, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true }));
  execFileSync(process.execPath, [`--experimental-sea-config=${config}`], { stdio: "inherit" });
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.copyFileSync(process.execPath, output);
  const npm = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  execFileSync(process.execPath, [npm, "exec", "--yes", "--package=postject@1.0.0-alpha.6", "--", "postject", output, "NODE_SEA_BLOB", blob,
    "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"], { stdio: "inherit" });
  console.log(`Created ${output}`);
} finally {
  fs.rmSync(build, { recursive: true, force: true });
}
