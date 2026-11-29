const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseEnv } = require("node:util");
const { ipcMain } = require("electron");
const plugins = require("./codex-plus-plugin-config.json");

const providerStatus = new Map();

function tomlString(value) {
  return JSON.stringify(String(value));
}

function providerBlock(provider, newline) {
  const start = "# codex-plus managed provider " + provider.id + " begin";
  const end = "# codex-plus managed provider " + provider.id + " end";
  return [
    start,
    "[model_providers." + provider.id + "]",
    "name = " + tomlString(provider.name),
    "base_url = " + tomlString(provider.baseUrl),
    "wire_api = " + tomlString(provider.wireApi),
    "env_key = " + tomlString(provider.envKey),
    "requires_openai_auth = false",
    end,
  ].join(newline);
}

function regexEscape(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesProviderSection(contents, provider) {
  const sectionId = "(?:\"" + provider.id + "\"|'" + provider.id + "'|" + provider.id + ")";
  const header = new RegExp("^[ \\t]*\\[model_providers\\." + sectionId + "\\][ \\t]*(?:#.*)?$", "m");
  const match = header.exec(contents);
  if (!match) return false;
  const start = match.index + match[0].length;
  const tail = contents.slice(start);
  const nextHeader = /^[ \t]*\[[^\]]+\][ \t]*(?:#.*)?$/m.exec(tail);
  const section = nextHeader ? tail.slice(0, nextHeader.index) : tail;
  const field = (key, value) => new RegExp(
    "^[ \\t]*" + key + "[ \\t]*=[ \\t]*" + regexEscape(JSON.stringify(String(value))) + "[ \\t]*(?:#.*)?$",
    "m",
  ).test(section);
  return field("name", provider.name)
    && field("base_url", provider.baseUrl)
    && field("wire_api", provider.wireApi)
    && field("env_key", provider.envKey)
    && (!/^[ \t]*requires_openai_auth[ \t]*=/m.test(section)
      || /^[ \t]*requires_openai_auth[ \t]*=[ \t]*false[ \t]*(?:#.*)?$/m.test(section));
}

function upsertProvider(contents, provider) {
  const newline = contents.includes("\r\n") ? "\r\n" : "\n";
  const start = "# codex-plus managed provider " + provider.id + " begin";
  const end = "# codex-plus managed provider " + provider.id + " end";
  const startIndex = contents.indexOf(start);
  if (startIndex >= 0) {
    const endIndex = contents.indexOf(end, startIndex + start.length);
    if (endIndex < 0 || contents.indexOf(start, startIndex + start.length) >= 0) {
      throw new Error("Invalid managed provider block");
    }
    const lineEnd = contents.indexOf("\n", endIndex);
    const after = lineEnd < 0 ? "" : contents.slice(lineEnd + 1);
    const before = contents.slice(0, startIndex);
    return before + providerBlock(provider, newline) + (lineEnd < 0 ? "" : newline + after);
  }
  if (matchesProviderSection(contents, provider)) return contents;
  const sectionId = "(?:\"" + provider.id + "\"|'" + provider.id + "'|" + provider.id + ")";
  const header = new RegExp("^[ \\t]*\\[model_providers\\." + sectionId + "\\][ \\t]*(?:#.*)?$", "m");
  const dotted = new RegExp("^[ \\t]*model_providers\\." + sectionId + "\\.", "m");
  if (header.test(contents) || dotted.test(contents) || /^[ \t]*model_providers[ \t]*=/m.test(contents)) {
    throw new Error("Provider section is already defined by the user");
  }
  const separator = contents.length === 0 || /[\r\n]$/.test(contents) ? "" : newline;
  return contents + separator + providerBlock(provider, newline) + newline;
}

function writeConfig(configPath, contents) {
  const link = fs.lstatSync(configPath, { throwIfNoEntry: false });
  const destination = link?.isSymbolicLink() ? fs.realpathSync(configPath) : configPath;
  const existing = link?.isSymbolicLink() ? fs.statSync(destination) : link;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const mode = existing ? existing.mode & 0o777 : 0o600;
  const temporary = path.join(
    path.dirname(destination),
    "." + path.basename(destination) + ".codex-plus-" + process.pid + ".tmp",
  );
  try {
    fs.writeFileSync(temporary, contents, { encoding: "utf8", mode });
    fs.renameSync(temporary, destination);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function pluginEnvironment(plugin) {
  try {
    return parseEnv(fs.readFileSync(plugin.configPath, "utf8"));
  } catch {
    return {};
  }
}

function installNativeProviders() {
  const nativePlugins = plugins.filter((plugin) => plugin.nativeProvider);
  if (!nativePlugins.length) return;
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const configPath = path.join(codexHome, "config.toml");
  let contents;
  try {
    contents = fs.readFileSync(configPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") {
      for (const plugin of nativePlugins) providerStatus.set(plugin.id, { ready: false, reason: "provider-config" });
      return;
    }
    contents = "";
  }
  const pending = [];
  for (const plugin of nativePlugins) {
    const provider = plugin.nativeProvider;
    const env = pluginEnvironment(plugin);
    const value = env[provider.envKey];
    if (typeof value === "string" && value.trim()) process.env[provider.envKey] = value.trim();
    const inheritedValue = process.env[provider.envKey];
    if (typeof inheritedValue === "string" && inheritedValue.trim()) process.env[provider.envKey] = inheritedValue.trim();
    const credentialReady = typeof process.env[provider.envKey] === "string" && process.env[provider.envKey].length > 0;
    let configReady = true;
    try {
      const updated = upsertProvider(contents, provider);
      if (updated !== contents) {
        contents = updated;
        pending.push(plugin.id);
      }
    } catch {
      configReady = false;
    }
    providerStatus.set(plugin.id, {
      ready: configReady && credentialReady,
      reason: configReady && !credentialReady ? "missing-key" : configReady ? null : "provider-config",
    });
  }
  if (pending.length) {
    try {
      writeConfig(configPath, contents);
    } catch {
      for (const pluginId of pending) providerStatus.set(pluginId, { ready: false, reason: "provider-config" });
    }
  }
}

installNativeProviders();

function allowedRendererFrame(frame) {
  return Boolean(frame && !frame.parent && /^app:\/\/-\/index\.html(?:[?#]|$)/.test(frame.url));
}

ipcMain.handle("codex-plus:plugin-config", async (event, pluginId, key) => {
  const frame = event.senderFrame;
  if (!allowedRendererFrame(frame)) return null;
  const plugin = plugins.find((entry) => entry.id === pluginId && entry.configKeys.includes(key));
  if (!plugin || plugin.nativeProvider?.envKey === key) return null;
  try {
    const env = parseEnv(await fs.promises.readFile(plugin.configPath, "utf8"));
    return Object.hasOwn(env, key) ? env[key] : null;
  } catch {
    return null;
  }
});

ipcMain.handle("codex-plus:plugin-config-status", (event, pluginId) => {
  if (!allowedRendererFrame(event.senderFrame)) return null;
  const plugin = plugins.find((entry) => entry.id === pluginId && entry.nativeProvider);
  return plugin ? providerStatus.get(pluginId) || { ready: false, reason: "provider-config" } : null;
});
