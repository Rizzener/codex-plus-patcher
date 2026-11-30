const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RUNTIME_ROOT = "webview/assets/codex-plus/";
const MANIFEST_PATH = RUNTIME_ROOT + "runtime-manifest.js";
const API_VERSION = 1;

function discoverRuntimePluginManifests(directory, { optional = false } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (optional && error.code === "ENOENT") return [];
    throw error;
  }
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => path.join(directory, entry.name, "plugin.json"))
    .filter((manifest) => fs.existsSync(manifest))
    .sort();
}

function validateConnectOrigins(origins) {
  if (!Array.isArray(origins)) throw new Error("connectOrigins must be an array");
  return [...new Set(origins.map((origin) => {
    const url = typeof origin === "string" && URL.canParse(origin) ? new URL(origin) : null;
    const loopback = ["localhost", "127.0.0.1", "[::1]"];
    if (!url || url.origin !== origin || !/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(url.hostname) ||
        !(url.protocol === "https:" || (url.protocol === "http:" && loopback.includes(url.hostname)))) {
      throw new Error(`Invalid connect origin ${JSON.stringify(origin)}; use an HTTPS origin or loopback HTTP origin`);
    }
    return origin;
  }))];
}

function validateNativeProvider(pluginId, descriptor, configKeys) {
  if (descriptor == null) return { provider: null, models: [] };
  if (typeof descriptor !== "object" || Array.isArray(descriptor)) {
    throw new Error("nativeProvider must be an object");
  }
  const { name, baseUrl, envKey, models } = descriptor;
  if (typeof name !== "string" || !name.trim()) throw new Error("nativeProvider.name must be a non-empty string");
  const url = typeof baseUrl === "string" && URL.canParse(baseUrl) ? new URL(baseUrl) : null;
  if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !url.pathname.replace(/\/+$/, "").endsWith("/v1")) {
    throw new Error("nativeProvider.baseUrl must be an HTTPS base URL ending in /v1");
  }
  if (typeof envKey !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(envKey) || !configKeys.includes(envKey)) {
    throw new Error("nativeProvider.envKey must be declared in configKeys");
  }
  if (!Array.isArray(models) || models.length === 0) {
    throw new Error("nativeProvider.models must contain at least one model");
  }
  const modelIds = new Set();
  const nativeModels = models.map((model) => {
    if (typeof model !== "object" || model == null || Array.isArray(model) ||
        typeof model.id !== "string" || !model.id || model.id !== model.id.trim() ||
        model.id.length > 200 || /[\u0000-\u0020\u007f]/.test(model.id)) {
      throw new Error("nativeProvider model ids must be non-empty values without whitespace or control characters");
    }
    if (modelIds.has(model.id)) throw new Error("nativeProvider model ids must be unique");
    modelIds.add(model.id);
    if (typeof model.title !== "string" || !model.title.trim()) {
      throw new Error("nativeProvider model titles must be non-empty strings");
    }
    return { id: model.id, title: model.title.trim(), providerId: pluginId };
  });
  return {
    provider: {
      id: pluginId,
      name: name.trim(),
      baseUrl: url.href.replace(/\/+$/, ""),
      wireApi: "responses",
      envKey,
    },
    models: nativeModels,
  };
}

function loadRuntimePlugins(manifestPaths = []) {
  const ids = new Set();
  const nativeModelIds = new Set();
  const nativeEnvKeys = new Set();
  let hasAccountSwitcher = false;
  return manifestPaths.map((manifestPath) => {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const { id, name, version, apiVersion, entry, connectOrigins = [], configKeys = [], nativeProvider,
        nativeAccountSwitcher = false, nativeAccounts = false, nativeSettingsPages = false } = manifest;
      if (typeof id !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(id)) {
        throw new Error("id must be a lowercase, hyphen-separated plugin identifier");
      }
      if (ids.has(id)) throw new Error(`duplicate plugin id "${id}"`);
      if (![name, version].every((value) => typeof value === "string" && value.trim())) {
        throw new Error("name and version must be non-empty strings");
      }
      if (apiVersion !== API_VERSION) throw new Error(`expected apiVersion ${API_VERSION}, got ${apiVersion}`);
      if (typeof nativeAccountSwitcher !== "boolean" || (nativeAccountSwitcher && hasAccountSwitcher)) {
        throw new Error("nativeAccountSwitcher must be a boolean and can be enabled by only one plugin");
      }
      if (typeof nativeAccounts !== "boolean" || typeof nativeSettingsPages !== "boolean") {
        throw new Error("nativeAccounts and nativeSettingsPages must be booleans");
      }
      if (!Array.isArray(configKeys) || !configKeys.every((key) =>
        typeof key === "string" && /^[A-Z][A-Z0-9_]*$/.test(key))) {
        throw new Error("configKeys must be an array of uppercase .env variable names");
      }
      const native = validateNativeProvider(id, nativeProvider, configKeys);
      if (native.provider && nativeEnvKeys.has(native.provider.envKey)) {
        throw new Error("nativeProvider envKey values must be unique across plugins");
      }
      if (native.provider) nativeEnvKeys.add(native.provider.envKey);
      for (const model of native.models) {
        if (nativeModelIds.has(model.id)) throw new Error("nativeProvider model ids must be unique across plugins");
        nativeModelIds.add(model.id);
      }
      if (typeof entry !== "string" || !/^[a-zA-Z0-9_-]+\.js$/.test(entry)) {
        throw new Error("entry must name a JavaScript file alongside the manifest");
      }
      const directory = path.dirname(path.resolve(manifestPath));
      const entryPath = path.join(directory, entry);
      if (!fs.lstatSync(entryPath).isFile()) throw new Error("entry must be a regular file");
      const content = fs.readFileSync(entryPath, "utf8");
      const metadata = JSON.stringify({ id, name, version, apiVersion });
      const source = `(function () {
  "use strict";
  const metadata = ${metadata};
  try {
    const api = window.CodexPlus;
    if (api.pluginApiVersion !== metadata.apiVersion) throw new Error("Incompatible plugin API version");
    if (api.plugins.has(metadata.id)) throw new Error("Plugin id is already registered");
    const module = { exports: {} };
    (function (module, exports) {
${content}
    })(module, module.exports);
    if (!module.exports || typeof module.exports !== "object") throw new Error("Expected a plugin definition in module.exports");
    api.registerPlugin({ ...module.exports, ...metadata, required: false, enabledByDefault: true });
  } catch (error) {
    window.CodexPlus.diagnostics.log("plugin.loadError", { id: metadata.id, message: String(error) });
  }
})();\n`;
      new vm.Script(source, { filename: entryPath });
      const origins = validateConnectOrigins(connectOrigins);
      ids.add(id);
      hasAccountSwitcher ||= nativeAccountSwitcher;
      return { id, file: `external/${id}.js`, source, connectOrigins: origins,
        configKeys: [...new Set(configKeys)], configPath: path.join(directory, ".env"),
        nativeProvider: native.provider, nativeModels: native.models, nativeAccountSwitcher, nativeAccounts, nativeSettingsPages };
    } catch (error) {
      throw new Error(`Cannot load runtime plugin manifest ${manifestPath}: ${error.message}`, { cause: error });
    }
  });
}

function addRuntimePluginAssets(assets, plugins = []) {
  if (plugins.length === 0) return assets;
  const occupied = new Set(assets.map(([file]) => file));
  const manifest = assets.find(([file]) => file === MANIFEST_PATH);
  if (!manifest || typeof manifest[1] !== "string") throw new Error("Selected patch set has no Codex Plus runtime manifest");
  if (!occupied.has(RUNTIME_ROOT + "api/models.js")) throw new Error("Selected patch set does not include the external plugin API");
  const pluginAssets = plugins.map(({ file, source }) => {
    const assetPath = RUNTIME_ROOT + file;
    if (occupied.has(assetPath)) throw new Error(`Runtime plugin asset already exists: ${assetPath}`);
    occupied.add(assetPath);
    return [assetPath, source];
  });
  const files = JSON.stringify(plugins.map(({ file }) => file));
  return [
    ...assets.map((asset) => asset === manifest
      ? [MANIFEST_PATH, `${manifest[1]}\nwindow.__CodexPlusLoadRuntimeFiles?.(${files});\n`, ...manifest.slice(2)]
      : asset),
    ...pluginAssets,
  ];
}

function extendConnectSources(html, origins = []) {
  if (!origins.length) return html;
  const policy = /(<meta\b[^>]*\bhttp-equiv=["']Content-Security-Policy["'][^>]*\bcontent=")([^"]*)(")/gi;
  if ([...html.matchAll(policy)].length !== 1) {
    throw new Error("External plugin connections require a single renderer Content-Security-Policy meta tag");
  }
  return html.replace(policy, (tag, prefix, content, suffix) => {
    const directives = content.split(";");
    const matches = directives.map((directive, index) => /^\s*connect-src\s/i.test(directive) ? index : -1)
      .filter((index) => index >= 0);
    if (matches.length !== 1) throw new Error("External plugin connections require a single connect-src directive");
    const index = matches[0];
    const [name, ...sources] = directives[index].trim().split(/\s+/);
    directives[index] = ` ${name} ${[...new Set([...sources.filter((source) => source !== "'none'"), ...origins])].join(" ")}`;
    return prefix + directives.join(";") + suffix;
  });
}

module.exports = { addRuntimePluginAssets, discoverRuntimePluginManifests, extendConnectSources, loadRuntimePlugins };
