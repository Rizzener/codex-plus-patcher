const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { applyWindowsApp, closeWindowsAppProcesses, defaultWindowsSource, launchWindowsApp,
  windowsAppProcessIds } = require("./core/windows-app");
const { promptRunningCopyAction } = require("./core/windows-launcher-menu");
const { discoverRuntimePluginManifests, loadRuntimePlugins } = require("./core/runtime-plugins");

async function main() {
  const codexHome = path.join(os.homedir(), ".codex");
  const pluginsDir = path.join(codexHome, "patches");
  const targetApp = path.join(path.dirname(process.execPath), "Codex Plus-win32");
  const userData = path.join(process.env.APPDATA || os.homedir(), "Codex");
  fs.mkdirSync(pluginsDir, { recursive: true });
  const runtimePlugins = loadRuntimePlugins(discoverRuntimePluginManifests(pluginsDir));
  const dryRun = process.argv.includes("--dry-run");
  if (!dryRun) {
    const activePids = windowsAppProcessIds(targetApp);
    if (activePids.length) {
      const action = await promptRunningCopyAction({ pids: activePids });
      if (action === "exit") return;
      if (action === "launch") {
        const launched = await launchWindowsApp({ targetApp, devHome: codexHome, electronUserDataPath: userData });
        console.log(`Started Codex Plus (PID ${launched.pid}); the existing window may be activated.`);
        return;
      }
      console.log("Closing the active patched Codex copy...");
      await closeWindowsAppProcesses(targetApp);
    }
  }
  const result = applyWindowsApp({ sourceApp: defaultWindowsSource(), targetApp, runtimePlugins, dryRun });
  if (dryRun) {
    console.log(JSON.stringify({ patchSet: result.patchSet, targetApp, codexHome, userData,
      pluginsDir, plugins: runtimePlugins.map(({ id }) => id) }, null, 2));
    return;
  }
  console.log(`${result.updated ? "Updated" : "Created"} ${targetApp}`);
  const launched = await launchWindowsApp({ targetApp, devHome: codexHome, electronUserDataPath: userData });
  console.log(`Started Codex Plus (PID ${launched.pid})`);
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exitCode = 1;
  if (process.platform === "win32" && process.stdin.isTTY) {
    process.stdout.write("Press Enter to close...");
    process.stdin.resume();
    process.stdin.once("data", () => process.stdin.pause());
  }
});
