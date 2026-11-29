const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { parseEnv } = require("node:util");
const { loadRuntimePlugins } = require("../src/core/runtime-plugins");

const manifest = path.resolve(__dirname, "../plugins/omniroute-free-auto/plugin.json");

test("OmniRoute Free Auto sends the configured model and streams split UTF-8 events", async () => {
  const [{ source, configKeys }] = loadRuntimePlugins([manifest]);
  assert.deepEqual(configKeys, ["OMNIROUTE_API_KEY"]);
  let provider;
  let model;
  let fetchCount = 0;
  let configuredValue = null;
  const api = {
    pluginApiVersion: 1,
    plugins: new Map(),
    diagnostics: { log() { assert.fail("Plugin failed to start"); } },
    registerPlugin(plugin) { plugin.start(api); },
    pluginConfig: { get: async () => configuredValue },
    providers: { register(value) { provider = value; } },
    models: { register(value) { model = value; } },
  };
  const chunks = Buffer.from(
    'data: {"choices":[{"delta":{"content":"Привет"}}]}\r\n\r\n' +
    'data: {"choices":[{"delta":{"content":"!"}}]}\n\ndata: [DONE]\n\n',
  );
  const signal = new AbortController().signal;
  vm.runInNewContext(source, {
    window: { CodexPlus: api },
    TextDecoderStream,
    fetch: async (url, options) => {
      fetchCount++;
      assert.equal(url, "https://omniroute.knoxnet.space/v1/chat/completions");
      assert.equal(options.headers.Authorization, "Bearer fake-test-value");
      assert.equal(options.signal, signal);
      assert.deepEqual(JSON.parse(options.body), {
        model: "free-auto", messages: [{ role: "user", content: "hello" }], stream: true,
      });
      const body = new ReadableStream({
        start(controller) {
          for (const byte of chunks) controller.enqueue(new Uint8Array([byte]));
          controller.close();
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    },
  });
  assert.equal(model.id, "free-auto");
  assert.equal(model.title, "Free Auto");
  const request = { model: model.id, messages: [{ role: "user", content: "hello" }], signal };
  await assert.rejects(provider.stream(request).next(), { code: "PLUGIN_CONFIG_MISSING" });
  assert.equal(fetchCount, 0);
  configuredValue = "fake-test-value";
  const streamed = [];
  for await (const chunk of provider.stream(request)) streamed.push(chunk);
  assert.deepEqual(streamed, ["Привет", "!"]);
  assert.equal(fetchCount, 1);
});

test("plugin configuration reads only declared names from the top-level Codex renderer", async () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../src/runtime/host/pluginConfig.cjs"), "utf8");
  let handle;
  let reads = 0;
  const modules = {
    "node:fs/promises": { readFile: async () => { reads++; return "ALLOWED=fixture\nUNDECLARED=other"; } },
    "node:util": { parseEnv },
    electron: { ipcMain: { handle(_channel, callback) { handle = callback; } } },
    "./codex-plus-plugin-config.json": [{ id: "fixture", configKeys: ["ALLOWED"], configPath: "fixture-path" }],
  };
  vm.runInNewContext(source, { require: (id) => modules[id] });
  const sender = { senderFrame: { url: "app://-/index.html", parent: null } };
  assert.equal(await handle(sender, "fixture", "UNDECLARED"), null);
  assert.equal(await handle({ senderFrame: { ...sender.senderFrame, parent: {} } }, "fixture", "ALLOWED"), null);
  assert.equal(await handle({ senderFrame: { url: "https://example.test/index.html" } }, "fixture", "ALLOWED"), null);
  assert.equal(reads, 0);
  assert.equal(await handle(sender, "fixture", "ALLOWED"), "fixture");
  assert.equal(reads, 1);
});
