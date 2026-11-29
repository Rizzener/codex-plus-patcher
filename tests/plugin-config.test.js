const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { parseEnv } = require("node:util");

function loadPluginConfig(t, { envText, existingConfig = "" }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-native-provider-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const codexHome = path.join(root, "codex");
  const pluginDirectory = path.join(root, "plugins", "fixture");
  const configPath = path.join(pluginDirectory, ".env");
  fs.mkdirSync(pluginDirectory, { recursive: true });
  fs.writeFileSync(configPath, envText);
  fs.mkdirSync(codexHome, { recursive: true });
  const profileConfig = path.join(codexHome, "config.toml");
  if (existingConfig) fs.writeFileSync(profileConfig, existingConfig);
  const plugin = {
    id: "fixture",
    configKeys: ["ALLOWED", "NATIVE_KEY"],
    configPath,
    nativeProvider: {
      id: "fixture",
      name: "Fixture Gateway",
      baseUrl: "https://gateway.example/v1",
      wireApi: "responses",
      envKey: "NATIVE_KEY",
    },
  };
  const handlers = new Map();
  const processState = { env: { CODEX_HOME: codexHome }, pid: process.pid };
  const modules = {
    "node:fs": fs,
    "node:os": os,
    "node:path": path,
    "node:util": { parseEnv },
    electron: { ipcMain: { handle(channel, callback) { handlers.set(channel, callback); } } },
    "./codex-plus-plugin-config.json": [plugin],
  };
  const source = fs.readFileSync(path.resolve(__dirname, "../src/runtime/host/pluginConfig.cjs"), "utf8");
  vm.runInNewContext(source, { require: (id) => modules[id], process: processState });
  return { configHandler: handlers.get("codex-plus:plugin-config"),
    statusHandler: handlers.get("codex-plus:plugin-config-status"), profileConfig, processState };
}

test("native provider startup loads only its declared key and keeps it out of renderer IPC", async (t) => {
  const state = loadPluginConfig(t, { envText: "ALLOWED=fixture-value\nNATIVE_KEY=fixture-secret\n" });
  const sender = { senderFrame: { url: "app://-/index.html", parent: null } };
  assert.equal(state.processState.env.NATIVE_KEY, "fixture-secret");
  assert.equal(await state.configHandler(sender, "fixture", "ALLOWED"), "fixture-value");
  assert.equal(await state.configHandler(sender, "fixture", "NATIVE_KEY"), null);
  assert.equal(await state.configHandler(sender, "fixture", "UNDECLARED"), null);
  assert.equal(await state.configHandler({ senderFrame: { ...sender.senderFrame, parent: {} } }, "fixture", "ALLOWED"), null);
  const status = await state.statusHandler(sender, "fixture");
  assert.equal(status.ready, true);
  assert.equal(status.reason, null);
  const profile = fs.readFileSync(state.profileConfig, "utf8");
  assert.match(profile, /\[model_providers\.fixture\]/);
  assert.match(profile, /base_url = "https:\/\/gateway\.example\/v1"/);
  assert.match(profile, /wire_api = "responses"/);
  assert.match(profile, /env_key = "NATIVE_KEY"/);
  assert.match(profile, /requires_openai_auth = false/);
  assert.doesNotMatch(profile, /fixture-secret/);
});

test("missing native credentials and conflicting provider sections are reported without overwriting user config", async (t) => {
  const missing = loadPluginConfig(t, { envText: "ALLOWED=fixture-value\n" });
  const sender = { senderFrame: { url: "app://-/index.html", parent: null } };
  const missingStatus = await missing.statusHandler(sender, "fixture");
  assert.equal(missingStatus.ready, false);
  assert.equal(missingStatus.reason, "missing-key");
  assert.match(fs.readFileSync(missing.profileConfig, "utf8"), /codex-plus managed provider fixture begin/);

  const original = '[model_providers.fixture]\n' +
    'name = "Fixture Gateway"\n' +
    'base_url = "https://gatewayXexample/v1"\n' +
    'wire_api = "responses"\n' +
    'env_key = "NATIVE_KEY"\n' +
    'requires_openai_auth = false\n';
  const conflict = loadPluginConfig(t, { envText: "NATIVE_KEY=fixture-secret\n", existingConfig: original });
  const conflictStatus = await conflict.statusHandler(sender, "fixture");
  assert.equal(conflictStatus.ready, false);
  assert.equal(conflictStatus.reason, "provider-config");
  assert.equal(fs.readFileSync(conflict.profileConfig, "utf8"), original);
});
