const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const { asarIntegrityHash, readAsar, sha256, transformAsarBuffer } = require("./asar");
const { addRuntimePluginAssets } = require("./runtime-plugins");
const { windowsRuntimeAssets } = require("../runtime/assets");
const patch = require("../patches/windows/26.1117.41037-29803");

const executableName = "ChatGPT.exe";
const asarPath = "resources/app.asar";
const markerFile = ".codex-plus-win32.json";
const DEFAULT_WINDOWS_TARGET = path.resolve("work", "Codex Plus-win32");

function defaultWindowsSource() {
  const script = "(Get-AppxPackage -Name OpenAI.Codex | Sort-Object { [Version]$_.Version } -Descending | Select-Object -First 1).InstallLocation";
  const installPath = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true }).trim();
  if (!installPath) throw new Error("Microsoft Store Codex was not found. Pass --source with the directory containing ChatGPT.exe.");
  return path.join(installPath, "app");
}

function archiveIdentity(buffer) {
  const { dataStart, header } = readAsar(buffer);
  const entry = header.files?.["package.json"];
  if (!entry || entry.unpacked) throw new Error("Missing packed Windows app metadata");
  const start = dataStart + Number(entry.offset);
  const pkg = JSON.parse(buffer.subarray(start, start + entry.size).toString("utf8"));
  return { version: pkg.version, bundleVersion: String(pkg.codexBuildNumber), asarSha256: sha256(buffer) };
}

function replaceWindowsAsarIntegrity(executable, originalHash, patchedHash) {
  // This fixed-size PE resource keeps the runtime's ASAR integrity check active.
  const entry = (hash) => Buffer.from(JSON.stringify([{ file: "resources\\app.asar", alg: "SHA256", value: hash }]));
  const original = entry(originalHash);
  const offset = executable.indexOf(original);
  if (offset < 0 || executable.indexOf(original, offset + 1) !== -1 || !/^[a-f0-9]{64}$/.test(patchedHash)) {
    throw new Error("Expected a unique Windows app.asar SHA-256 integrity resource");
  }
  const patched = Buffer.from(executable);
  entry(patchedHash).copy(patched, offset);
  return patched;
}

function resolveWindowsTarget(target) {
  const parent = path.dirname(target);
  if (fs.existsSync(parent)) return path.join(fs.realpathSync(parent), path.basename(target));
  if (parent === target) throw new Error(`Windows target drive is unavailable: ${target}`);
  return path.join(resolveWindowsTarget(parent), path.basename(target));
}

function applyWindowsApp({ sourceApp, targetApp, runtimePlugins = [], dryRun = false }) {
  const source = fs.realpathSync(sourceApp);
  const target = resolveWindowsTarget(path.resolve(targetApp));
  const relativeTarget = path.relative(source, target);
  if (!relativeTarget || (!path.isAbsolute(relativeTarget) &&
      relativeTarget !== ".." && !relativeTarget.startsWith(".." + path.sep))) {
    throw new Error("The Windows target must be outside the source app directory");
  }

  const sourceAsar = fs.readFileSync(path.join(source, asarPath));
  const identity = archiveIdentity(sourceAsar);
  if (identity.version !== patch.codexVersion || identity.bundleVersion !== patch.bundleVersion ||
      identity.asarSha256 !== patch.asarSha256) {
    throw new Error(`Unsupported Windows Codex ${identity.version} build ${identity.bundleVersion} (app.asar SHA-256 ${identity.asarSha256})`);
  }
  const sourceExecutable = fs.readFileSync(path.join(source, executableName));
  if (sha256(sourceExecutable) !== patch.executableSha256) throw new Error("Unsupported Windows Codex executable SHA-256");

  const config = { sourceFamily: "codex", platform: "win32", patchSetId: patch.id,
    codexVersion: identity.version, bundleVersion: identity.bundleVersion };
  const assetFiles = addRuntimePluginAssets(windowsRuntimeAssets(config), runtimePlugins);
  const configPlugins = runtimePlugins.filter(({ configKeys }) => configKeys?.length)
    .map(({ id, configKeys, configPath }) => ({ id, configKeys, configPath }));
  if (configPlugins.length) {
    assetFiles.push(
      [".vite/build/codex-plus-plugin-config.cjs", fs.readFileSync(path.join(__dirname, "../runtime/host/pluginConfig.cjs"), "utf8")],
      [".vite/build/codex-plus-plugin-config.json", JSON.stringify(configPlugins)],
    );
  }
  const origins = [...new Set(runtimePlugins.flatMap(({ connectOrigins }) => connectOrigins))];
  const transforms = [
    ["webview/index.html", (html) => patch.patchHtml(html, origins)],
    ...patch.fileTransforms,
    ...(configPlugins.length ? patch.pluginConfigTransforms : []),
  ];
  const patchedFiles = transforms.map(([file]) => file);
  const result = {
    sourceApp: source, targetApp: target, patchSet: patch.id, codexVersion: identity.version,
    bundleVersion: identity.bundleVersion, patches: ["windows-plugin-runtime"], patchedFiles,
    addedFiles: assetFiles.map(([file]) => file), dryRun, platform: "win32",
  };
  if (dryRun) return result;
  if (fs.lstatSync(target, { throwIfNoEntry: false })) {
    throw new Error(`Windows target already exists: ${target}. Choose a fresh --target directory.`);
  }

  const transformed = transformAsarBuffer(sourceAsar, transforms, { assetFiles });
  const patchedAsarIntegrityHash = asarIntegrityHash(transformed.buffer);
  const executable = replaceWindowsAsarIntegrity(sourceExecutable, asarIntegrityHash(sourceAsar), patchedAsarIntegrityHash);

  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, ".codex-plus-win32-"));
  const replacedFiles = new Set([path.join(source, asarPath), path.join(source, executableName)]);
  try {
    fs.cpSync(source, stage, {
      recursive: true,
      filter: (entry) => !replacedFiles.has(entry),
    });
    fs.writeFileSync(path.join(stage, asarPath), transformed.buffer);
    fs.writeFileSync(path.join(stage, executableName), executable);
    fs.writeFileSync(path.join(stage, markerFile), JSON.stringify(config));
    fs.renameSync(stage, target);
  } catch (error) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  return { ...result, patchedAsarSha: transformed.sha256, patchedAsarIntegrityHash };
}

function launchWindowsApp({ targetApp, devHome, electronUserDataPath, remoteDebuggingPort }) {
  const target = fs.realpathSync(targetApp);
  const info = JSON.parse(fs.readFileSync(path.join(target, markerFile), "utf8"));
  if (info.platform !== "win32" || info.patchSetId !== patch.id) throw new Error("Target is not a supported patched Windows app");
  const profile = path.join(target, ".codex-plus-profile");
  const codexHome = devHome ?? path.join(profile, "codex-home");
  const userData = electronUserDataPath ?? path.join(profile, "electron");
  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  const command = path.join(target, executableName);
  const args = [`--user-data-dir=${userData}`];
  if (remoteDebuggingPort != null) {
    const port = Number(remoteDebuggingPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid remote debugging port");
    args.push(`--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1");
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: target, env: { ...process.env, CODEX_HOME: codexHome }, detached: true, stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve({ targetApp: target, command, args, pid: child.pid, devHome: codexHome, electronUserDataPath: userData });
    });
  });
}

module.exports = { DEFAULT_WINDOWS_TARGET, applyWindowsApp, defaultWindowsSource, launchWindowsApp, replaceWindowsAsarIntegrity };
