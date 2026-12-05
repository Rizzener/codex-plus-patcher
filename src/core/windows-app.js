const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const { asarIntegrityHash, readAsar, sha256, transformAsarBuffer } = require("./asar");
const { addRuntimePluginAssets } = require("./runtime-plugins");
const { windowsRuntimeAssets, runtimeRoot } = require("../runtime/assets");
const patch = require("../patches/windows/26.1117.41037-29803");

const executableName = "ChatGPT.exe";
const asarPath = "resources/app.asar";
const markerFile = ".codex-plus-win32.json";
const lockFile = ".codex-plus-update.lock";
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

function readManagedTarget(target) {
  if (!fs.lstatSync(target).isDirectory() || !fs.lstatSync(path.join(target, markerFile), { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Target is not a managed Windows Codex copy: ${target}`);
  }
  const info = JSON.parse(fs.readFileSync(path.join(target, markerFile), "utf8"));
  if (info.platform !== "win32" || info.patchSetId !== patch.id) {
    throw new Error(`Target was built with a different Windows patch set: ${target}`);
  }
  return info;
}

function reserveTarget(target) {
  const lock = path.join(target, lockFile);
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`A launch or update owns the Windows target lock: ${lock}`);
  }
  return () => fs.unlinkSync(lock);
}

function assertWindowsAppStopped(target) {
  const pids = windowsAppProcessIds(target);
  if (pids.length) throw new Error(`Close the patched Codex copy (PID ${pids.join(", ")}), including its tray icon, then retry apply.`);
}

function windowsAppProcessIds(target, { execute = execFileSync } = {}) {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    '$processIds = @(Get-CimInstance Win32_Process -Filter "Name = \'ChatGPT.exe\'" |',
    "Where-Object { $_.ExecutablePath -eq $env:CODEX_PLUS_TARGET_EXECUTABLE -and $_.CommandLine -notmatch '--type=' } |",
    "Select-Object -ExpandProperty ProcessId)",
    "ConvertTo-Json -InputObject $processIds -Compress",
  ].join("\n");
  const output = execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8", windowsHide: true, env: { ...process.env, CODEX_PLUS_TARGET_EXECUTABLE: path.resolve(target, executableName) },
  }).trim().replace(/^\uFEFF/, "");
  if (!output) return [];
  const parsed = JSON.parse(output);
  const values = Array.isArray(parsed) ? parsed : [parsed];
  return [...new Set(values.map(Number).filter((pid) => Number.isSafeInteger(pid) && pid > 0))];
}

async function closeWindowsAppProcesses(target, {
  findProcessIds = windowsAppProcessIds,
  killProcess = (pid) => execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    windowsHide: true, stdio: "ignore",
  }),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  timeoutMs = 15000,
} = {}) {
  const pids = findProcessIds(target);
  for (const pid of pids) {
    try {
      killProcess(pid);
    } catch (error) {
      if (findProcessIds(target).includes(pid)) {
        throw new Error(`Could not close patched Codex PID ${pid}: ${error.message}`, { cause: error });
      }
    }
  }
  const deadline = Date.now() + timeoutMs;
  let remaining = findProcessIds(target);
  while (remaining.length && Date.now() < deadline) {
    await sleep(200);
    remaining = findProcessIds(target);
  }
  if (remaining.length) {
    throw new Error(`Timed out waiting for patched Codex processes to close: ${remaining.join(", ")}`);
  }
  return pids;
}

function replaceWindowsPayload(target, stage, { rename = fs.renameSync } = {}) {
  const journal = [];
  try {
    for (const name of [executableName, asarPath, markerFile]) {
      const destination = path.join(target, name);
      const staged = path.join(stage, name);
      const backup = staged + ".previous";
      rename(destination, backup);
      journal.push({ destination, staged, backup, installed: false });
      rename(staged, destination);
      journal.at(-1).installed = true;
    }
  } catch (error) {
    try {
      for (const { destination, staged, backup, installed } of journal.reverse()) {
        if (installed) rename(destination, staged);
        rename(backup, destination);
      }
    } catch {
      const failure = new Error(`Windows update interrupted during rollback. Previous payload is preserved in ${stage}.`, { cause: error });
      failure.recoveryRequired = true;
      throw failure;
    }
    throw error;
  }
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

  const nativeProviders = runtimePlugins.flatMap(({ nativeProvider }) => nativeProvider ? [nativeProvider] : []);
  const nativeModels = runtimePlugins.flatMap(({ nativeModels: models = [] }) => models);
  const nativeAccountSwitcher = runtimePlugins.some((plugin) => plugin.nativeAccountSwitcher);
  const nativeAccounts = runtimePlugins.some((plugin) => plugin.nativeAccounts);
  const nativeSettingsPages = runtimePlugins.some((plugin) => plugin.nativeSettingsPages);
  const config = { sourceFamily: "codex", platform: "win32", patchSetId: patch.id,
    codexVersion: identity.version, bundleVersion: identity.bundleVersion, nativeProviders, nativeModels, nativeAccountSwitcher, nativeAccounts, nativeSettingsPages, newWindowOnLaunch: true,
  };
  const assetFiles = addRuntimePluginAssets(windowsRuntimeAssets(config), runtimePlugins);
  assetFiles.push([".vite/build/codex-plus-devtools.cjs",
    fs.readFileSync(path.join(runtimeRoot, "host/windowsDevtools.cjs"), "utf8")]);
  if (nativeAccounts || nativeAccountSwitcher) {
    assetFiles.push(
      [".vite/build/codex-plus-accounts.cjs", fs.readFileSync(path.join(runtimeRoot, "host/windowsAccountsMain.cjs"), "utf8")],
      [".vite/build/codex-plus-account-store.cjs", fs.readFileSync(path.join(runtimeRoot, "host/windowsAccountStore.cjs"), "utf8")],
      [".vite/build/codex-plus-account-usage.cjs", fs.readFileSync(path.join(runtimeRoot, "host/windowsAccountUsage.cjs"), "utf8")],
    );
  }
  const configPlugins = runtimePlugins.filter(({ configKeys, nativeProvider }) => configKeys?.length || nativeProvider)
    .map(({ id, configKeys, configPath, nativeProvider, nativeModels: models }) =>
      ({ id, configKeys, configPath, nativeProvider, nativeModels: models }));
  if (configPlugins.length) {
    assetFiles.push(
      [".vite/build/codex-plus-plugin-config.cjs", fs.readFileSync(path.join(runtimeRoot, "host/pluginConfig.cjs"), "utf8")],
      [".vite/build/codex-plus-plugin-config.json", JSON.stringify(configPlugins)],
    );
  }
  const origins = [...new Set(runtimePlugins.flatMap(({ connectOrigins }) => connectOrigins))];
  const transforms = [
    ["webview/index.html", (html) => patch.patchHtml(html, origins)],
    ...patch.fileTransforms,
    patch.newWindowTransform,
    ...(nativeAccounts || nativeAccountSwitcher ? patch.accountTransforms : []),
    ...(nativeSettingsPages ? [...patch.settingsPageTransforms, ...patch.usageRailTransforms] : []),
    ...(nativeAccounts ? patch.accountDispatchTransforms : []),
    ...(configPlugins.length ? patch.pluginConfigTransforms : []),
  ];
  const patchedFiles = [...new Set(transforms.map(([file]) => file))];
  const updating = Boolean(fs.lstatSync(target, { throwIfNoEntry: false }));
  if (updating) readManagedTarget(target);
  const result = {
    sourceApp: source, targetApp: target, patchSet: patch.id, codexVersion: identity.version,
    bundleVersion: identity.bundleVersion, patches: ["windows-plugin-runtime"], patchedFiles,
    addedFiles: assetFiles.map(([file]) => file), dryRun, platform: "win32", updated: updating,
  };
  if (dryRun) return result;
  const release = updating ? reserveTarget(target) : null;
  let stage;
  let recoveryRequired = false;
  try {
    if (updating) {
      assertWindowsAppStopped(target);
      if (!fs.lstatSync(path.dirname(path.join(target, asarPath))).isDirectory() ||
          !fs.lstatSync(path.join(target, asarPath)).isFile() ||
          !fs.lstatSync(path.join(target, executableName)).isFile()) {
        throw new Error("The managed Windows target payload is missing or redirected");
      }
    }
    const transformed = transformAsarBuffer(sourceAsar, transforms, { assetFiles });
    const patchedAsarIntegrityHash = asarIntegrityHash(transformed.buffer);
    const executable = replaceWindowsAsarIntegrity(sourceExecutable, asarIntegrityHash(sourceAsar), patchedAsarIntegrityHash);
    const parent = path.dirname(target);
    fs.mkdirSync(parent, { recursive: true });
    stage = fs.mkdtempSync(path.join(parent, ".codex-plus-win32-"));
    if (updating) {
      fs.mkdirSync(path.dirname(path.join(stage, asarPath)), { recursive: true });
    } else {
      const replacedFiles = new Set([path.join(source, asarPath), path.join(source, executableName)]);
      fs.cpSync(source, stage, {
        recursive: true,
        filter: (entry) => !replacedFiles.has(entry),
      });
    }
    fs.writeFileSync(path.join(stage, asarPath), transformed.buffer);
    fs.writeFileSync(path.join(stage, executableName), executable);
    fs.writeFileSync(path.join(stage, markerFile), JSON.stringify(config));
    if (updating) {
      assertWindowsAppStopped(target);
      replaceWindowsPayload(target, stage);
    } else {
      fs.renameSync(stage, target);
      stage = undefined;
    }
    return { ...result, patchedAsarSha: transformed.sha256, patchedAsarIntegrityHash };
  } catch (error) {
    recoveryRequired = Boolean(error.recoveryRequired);
    throw error;
  } finally {
    if (!recoveryRequired) {
      try {
        if (stage) fs.rmSync(stage, { recursive: true, force: true });
      } finally {
        release?.();
      }
    }
  }
}

function launchWindowsApp({ targetApp, devHome, electronUserDataPath, remoteDebuggingPort, newWindow = false }) {
  const target = fs.realpathSync(targetApp);
  const info = readManagedTarget(target);
  if (newWindow && !info.newWindowOnLaunch) {
    throw new Error("Эта копия ещё не поддерживает второе окно. Выбери пункт 2, чтобы обновить её.");
  }
  const profile = path.join(target, ".codex-plus-profile");
  const codexHome = devHome ?? path.join(profile, "codex-home");
  const userData = electronUserDataPath ?? path.join(profile, "electron");
  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  const command = path.join(target, executableName);
  const args = [`--user-data-dir=${userData}`];
  if (newWindow) args.push("--codex-plus-new-window");
  if (remoteDebuggingPort != null) {
    const port = Number(remoteDebuggingPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid remote debugging port");
    args.push(`--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1");
  }
  const release = reserveTarget(target);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: target, env: { ...process.env, CODEX_HOME: codexHome }, detached: true, stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve({ targetApp: target, command, args, pid: child.pid, devHome: codexHome, electronUserDataPath: userData });
    });
  }).finally(release);
}

module.exports = { DEFAULT_WINDOWS_TARGET, applyWindowsApp, closeWindowsAppProcesses, defaultWindowsSource,
  launchWindowsApp, replaceWindowsAsarIntegrity, replaceWindowsPayload, windowsAppProcessIds };
