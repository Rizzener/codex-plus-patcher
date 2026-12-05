const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const patch = require("../src/patches/windows/26.1117.41037-29803");

test("notification adapter forwards messages to Codex and fails closed without its service", () => {
  const code = fs.readFileSync(path.join(__dirname, "../src/runtime/api/notifications.js"), "utf8");
  const window = { CodexPlus: {}, CodexPlusHost: { adapters: {} } };
  vm.runInNewContext(code, { window });
  assert.throws(() => window.CodexPlus.notifications.show("failure", { type: "danger" }), /unavailable/);
  let called;
  window.CodexPlusHost.adapters.notifications.bind({ danger(message, options) { called = { message, options }; } });
  window.CodexPlus.notifications.show("failure", { type: "danger" });
  assert.equal(called.message, "failure");
  assert.equal(called.options.errorAnalytics.toastId, "codex-plus-plugin-notification");
  assert.throws(() => window.CodexPlus.notifications.show("message", { type: "other" }), /Invalid/);
});

test("Windows shortcuts toggle DevTools only in app windows", () => {
  const code = fs.readFileSync(path.join(__dirname, "../src/runtime/host/windowsDevtools.cjs"), "utf8");
  let created, input, toggled = 0, prevented = 0;
  const app = { on(_name, callback) { created = callback; } };
  const ipcMain = { handle() {} };
  vm.runInNewContext(code, { require: () => ({ app, ipcMain }) });
  const contents = {
    on(_name, callback) { input = callback; },
    getURL: () => "app://-/index.html",
    isDevToolsOpened: () => false,
    openDevTools() { toggled++; },
  };
  created(null, contents);
  const event = { preventDefault() { prevented++; } };
  input(event, { type: "keyDown", key: "F12" });
  input(event, { type: "keyDown", key: "I", control: true, shift: true });
  input(event, { type: "keyDown", key: "I", control: true });
  assert.equal(toggled, 2);
  assert.equal(prevented, 2);
});

test("the Windows native model adapter reuses Codex options and routes only registered ids", () => {
  const code = fs.readFileSync(path.join(__dirname, "../src/runtime/host/windowsModels.js"), "utf8");
  const selectedModel = {
    model: "gpt-6.2-sol",
    displayName: "GPT-6.2 Sol",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }],
  };
  const nextModel = { ...selectedModel, model: "gpt-6.2-astra", displayName: "GPT-6.2 Astra" };
  const window = {
    CodexPlus: { notifications: { show() {} } },
    CodexPlusHost: { adapters: {} },
    __CodexPlusRuntimeConfig: {
      nativeProviders: [{ id: "omniroute-free-auto" }],
      nativeModels: [{ id: "free-auto", title: "Free Auto", providerId: "omniroute-free-auto" }],
    },
    __codexPlusPluginConfigStatus: async () => ({ ready: true }),
  };
  const document = { addEventListener() {}, documentElement: { lang: "en" } };
  vm.runInNewContext(code, { window, document });
  const adapter = window.CodexPlusHost.adapters.pluginModels;
  const [models, options] = adapter.prepare(
    [selectedModel, nextModel], [{ model: selectedModel }, { model: nextModel }], selectedModel.model,
  );
  assert.equal(models[1].model, "free-auto");
  assert.equal(models[1].displayName, "Free Auto");
  assert.equal(options[1].model, models[1]);
  assert.equal(models[2].model, "gpt-6.2-astra");
  assert.equal(adapter.configForModel("free-auto", { model_reasoning_effort: "medium" }).model_provider,
    "omniroute-free-auto");
  const routed = adapter.requestForModel({ model: "free-auto", modelProvider: "openai" });
  assert.equal(routed.modelProvider, "omniroute-free-auto");
  assert.equal(routed.config.model_provider, "omniroute-free-auto");
  const restored = adapter.requestForModel({
    model: "gpt-6.2-sol",
    modelProvider: "omniroute-free-auto",
    config: { model_provider: "omniroute-free-auto" },
  });
  assert.equal(restored.modelProvider, "openai");
  assert.equal(restored.config.model_provider, "openai");
  const restoredWithMixedProviderState = adapter.requestForModel({
    model: "gpt-6.2-sol",
    modelProvider: "openai",
    config: { model_provider: "omniroute-free-auto" },
  });
  assert.equal(restoredWithMixedProviderState.modelProvider, "openai");
  assert.equal(restoredWithMixedProviderState.config.model_provider, "openai");
});

test("plugin model selection stays local and stock selection still uses Codex settings", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../src/runtime/host/windowsModels.js"), "utf8");
  const saved = new Map();
  const window = {
    localStorage: {
      getItem: (key) => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
      removeItem: (key) => saved.delete(key),
    },
    CodexPlusHost: { adapters: {} },
    __CodexPlusRuntimeConfig: {
      nativeProviders: [{ id: "test-provider" }],
      nativeModels: [{ id: "plugin-model", title: "Plugin Model", providerId: "test-provider" }],
    },
  };
  vm.runInNewContext(code, { window, document: { addEventListener() {} } });
  const adapter = window.CodexPlusHost.adapters.pluginModels;
  const react = { useSyncExternalStore: (_, snapshot) => snapshot(), useMemo: (create) => create() };
  const stock = { model: "gpt-example", reasoningEffort: "medium" };
  const calls = [];
  const select = (...args) => calls.push(args);
  const settings = (thread = null) => adapter.useSelection(react, stock, select, "local", thread);
  await settings()[1]("plugin-model", "low");
  assert.equal(settings()[0].model, "plugin-model");
  assert.equal(settings("another-thread")[0].model, stock.model);
  const original = { collaborationMode: { mode: "plan", settings: { model: stock.model } } };
  const opening = adapter.openingRequest(original, "local");
  assert.equal(opening.collaborationMode.mode, "plan");
  assert.equal(opening.collaborationMode.settings.model, "plugin-model");
  assert.equal(adapter.openingRequest(original, "remote"), original);
  const durable = { ...original, mode: "durable" };
  assert.equal(adapter.openingRequest(durable, "local"), durable);
  adapter.rememberOpenedThread(opening, "local", "new-thread");
  assert.equal(settings("new-thread")[0].model, "plugin-model");
  const turn = adapter.requestForModel({ model: stock.model, ...original }, "local", "new-thread");
  assert.equal(turn.model, "plugin-model");
  assert.equal(turn.collaborationMode.settings.model, "plugin-model");
  assert.equal(turn.modelProvider, "test-provider");
  const reloaded = { ...window, CodexPlusHost: { adapters: {} } };
  vm.runInNewContext(code, { window: reloaded, document: { addEventListener() {} } });
  const restored = reloaded.CodexPlusHost.adapters.pluginModels.useModelSettings(react, stock, "local", "new-thread");
  assert.equal(restored.model, "plugin-model");
  assert.deepEqual(calls, []);
  settings()[1](stock.model, "medium");
  assert.equal(settings()[0], stock);
  assert.deepEqual(calls, [[stock.model, "medium", undefined]]);
});

test("selecting a native model shows a Codex notification when its .env key is missing", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../src/runtime/host/windowsModels.js"), "utf8");
  const notifications = [];
  const model = { model: "gpt-6.2-sol", displayName: "GPT-6.2 Sol" };
  const window = {
    CodexPlus: { notifications: { show(message, options) { notifications.push({ message, options }); } } },
    CodexPlusHost: { adapters: {} },
    __CodexPlusRuntimeConfig: {
      nativeProviders: [{ id: "omniroute-free-auto" }],
      nativeModels: [{ id: "free-auto", title: "Free Auto", providerId: "omniroute-free-auto" }],
    },
    __codexPlusPluginConfigStatus: async () => ({ ready: false, reason: "missing-key" }),
  };
  const document = { addEventListener() {}, documentElement: { lang: "ru" } };
  vm.runInNewContext(code, { window, document });
  window.CodexPlusHost.adapters.pluginModels.prepare([model], [{ model }], "free-auto");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].message, /\.env/);
  assert.equal(notifications[0].options.type, "danger");
});

test("Windows notification hook matches exactly one native composer anchor", () => {
  const [, transform] = patch.fileTransforms[2];
  const input = 'var e_=n("i5AJ");nw=(0,i.gh)(Q.PR),nb=';
  assert.match(transform(input), /notifications\.bind\(nw\.get\(CPXNT\.Id\)\)/);
  assert.throws(() => transform("other"), /Windows notification module/);
  assert.throws(() => transform(input + input), /Windows notification module/);
});

test("Windows DevTools preferences fail closed when the expected anchors change", () => {
  const [, transform] = patch.fileTransforms[4];
  const anchor = "devTools:this.options.allowDevtools";
  assert.equal(transform(anchor + ";" + anchor), "devTools:!0;devTools:!0");
  assert.throws(() => transform(anchor), /Unexpected Windows DevTools preference anchors/);
});

test("Windows repeat launch requests a fresh native window and preserves ordinary activation", async () => {
  const [, transform] = patch.newWindowTransform;
  const source = `async function start(Z,eM,eB,B){
    let out,te=async(e,t)=>{try{let r=eM.getPrimaryWindow()??await eB("/");out=r}catch(e){throw e}};
    Z(e=>{let t=null!=B.windowsActivation?Aq(e):null;return te()});
    return ()=>out;
  }`;
  assert.throws(() => transform(""), /second instance window action/);
  let launch;
  const start = Function("return " + transform(source))();
  const readWindow = await start((handler) => { launch = handler; }, { getPrimaryWindow: () => "existing" },
    async () => "new", { windowsActivation: null });
  await launch([]);
  assert.equal(readWindow(), "existing");
  launch(["--codex-plus-new-window"]);
  await Promise.resolve();
  assert.equal(readWindow(), "new");
});
