const { readFile } = require("node:fs/promises");
const { parseEnv } = require("node:util");
const { ipcMain } = require("electron");
const plugins = require("./codex-plus-plugin-config.json");

ipcMain.handle("codex-plus:plugin-config", async (event, pluginId, key) => {
  const frame = event.senderFrame;
  if (!frame || frame.parent || !/^app:\/\/-\/index\.html(?:[?#]|$)/.test(frame.url)) return null;
  const plugin = plugins.find((entry) => entry.id === pluginId && entry.configKeys.includes(key));
  if (!plugin) return null;
  try {
    const env = parseEnv(await readFile(plugin.configPath, "utf8"));
    return Object.hasOwn(env, key) ? env[key] : null;
  } catch {
    // Never forward dotenv contents or filesystem errors into the renderer.
    return null;
  }
});
