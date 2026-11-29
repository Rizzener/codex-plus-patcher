const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { parseArgs } = require("../src/cli");
const { readAsar, sha256, transformAsarBuffer, walkFiles } = require("../src/core/asar");
const { applyPatchSet, preflightPatchSet } = require("../src/core/patch-engine");
const { loadRuntimePlugins } = require("../src/core/runtime-plugins");
const { patchSets } = require("../src/patches");
const { codexPlusRuntimeAssets } = require("../src/runtime/assets");

const runtimePath = "webview/assets/codex-plus/";

function pluginFixture(t, manifestOverrides = {}, source = "module.exports = {};") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-plugin-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const manifest = path.join(dir, "plugin.json");
  fs.writeFileSync(manifest, JSON.stringify({
    id: "test-models",
    name: "Test Models",
    version: "1.0.0",
    apiVersion: 1,
    entry: "main.js",
    ...manifestOverrides,
  }));
  fs.writeFileSync(path.join(dir, "main.js"), source);
  return manifest;
}

function emptyAsar() {
  const json = Buffer.from('{"files":{}}');
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(8 + json.length, 4);
  prefix.writeUInt32LE(4 + json.length, 8);
  prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json]);
}

test("a separately packaged plugin registers and streams a model from the rebuilt ASAR", async (t) => {
  const broken = pluginFixture(t, { id: "broken-plugin" }, "throw new Error('fixture failure');");
  const manifest = pluginFixture(t, { connectOrigins: ["http://127.0.0.1:8080"] }, `
    let dispose;
    module.exports = {
      start(api) {
        dispose = api.providers.register({
          id: "fixture",
          async *stream({ model, messages, signal }) {
            try {
              if (signal?.aborted) throw signal.reason;
              yield model;
              yield messages[0].content;
            } finally {
              window.providerClosed = true;
            }
          },
        });
        api.models.register({ id: "demo", title: "Demo", providerId: "fixture", providerModel: "remote-id" });
      },
      stop() { dispose(); },
    };
  `);
  const args = parseArgs(["apply", "--load-plugin", broken, "--load-plugin", manifest, "--dry-run"]);
  const runtimePlugins = loadRuntimePlugins(args.runtimePluginManifests);
  const [titleTransform] = patchSets.find(({ sourceFamily }) => sourceFamily === "codex").patches
    .flatMap(({ fileTransforms }) => fileTransforms)
    .filter(([file]) => file === "webview/index.html")
    .map(([, transform]) => transform);
  const titleFile = "webview/index.html";
  const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'self'"><title>Codex</title>`;
  const source = transformAsarBuffer(emptyAsar(), [], { assetFiles: [[titleFile, html]] }).buffer;
  const identity = { version: "1.2.3", bundleVersion: "1", asarSha256: sha256(source) };
  const transform = (text, { runtimePluginOrigins }) => titleTransform(text, { runtimePluginOrigins });
  Object.assign(transform, { ownerPatchSetId: "test", variantId: "test/title", transformOrder: 0 });
  const patchSet = { id: "test", codexVersion: identity.version, bundleVersion: identity.bundleVersion,
    asarSha256: identity.asarSha256, assetFiles: codexPlusRuntimeAssets(),
    fileTransforms: [[titleFile, transform]] };
  const { addedFiles } = await applyPatchSet({ patchSet, runtimePlugins, dryRun: true });
  assert.ok(addedFiles.includes(runtimePath + "external/test-models.js"));
  const preflight = preflightPatchSet({
    identity, patchSet, runtimePlugins, operations: { readSourceAsar: () => source },
  });
  assert.equal(preflight.assetFileCount, addedFiles.length);

  // Use the same patch-engine archive writer with a temporary copied fixture.
  const dir = path.dirname(manifest);
  const target = path.join(dir, "Copy.app");
  const applied = await applyPatchSet({
    sourceApp: "fixture",
    targetApp: target,
    patchSet,
    runtimePlugins,
    operations: {
      run(command) {
        if (command !== "/usr/bin/ditto") return;
        const resources = path.join(target, "Contents", "Resources");
        fs.mkdirSync(resources, { recursive: true });
        fs.writeFileSync(path.join(resources, "app.asar"), source);
      },
      replacePlistString() {},
      setPlistBuddyValue() {},
    },
  });
  assert.equal(applied.patchedAsarSha, preflight.patchedAsarSha256);
  const archive = readAsar(path.join(target, "Contents", "Resources", "app.asar"));
  const entries = new Map(walkFiles(archive.header));
  const title = entries.get(titleFile);
  const titleStart = archive.dataStart + Number(title.offset);
  assert.match(archive.buffer.subarray(titleStart, titleStart + title.size).toString(),
    /default-src 'none'; connect-src 'self' http:\/\/127\.0\.0\.1:8080/);
  const runnable = new Set(["api/index.js", "api/diagnostics.js", "api/models.js",
    "external/broken-plugin.js", "external/test-models.js"]);
  const window = {};
  const context = vm.createContext({ window });
  function run(file) {
    const entry = entries.get(runtimePath + file);
    const start = archive.dataStart + Number(entry.offset);
    vm.runInContext(archive.buffer.subarray(start, start + entry.size).toString(), context, { filename: file });
  }
  window.__CodexPlusLoadRuntimeFiles = (files) => files.filter((file) => runnable.has(file)).forEach(run);
  run("runtime-manifest.js");
  const api = window.CodexPlus;
  assert.equal(api.plugins.get("test-models").version, "1.0.0");
  assert.equal(api.diagnostics.snapshot().find(({ event }) => event === "plugin.loadError").details.id, "broken-plugin");
  assert.equal(api.models.list()[0].title, "Demo");
  const messages = [{ role: "user", content: "hello" }];
  const chunks = [];
  for await (const chunk of api.models.stream("demo", { messages })) chunks.push(chunk);
  assert.deepEqual(chunks, ["remote-id", "hello"]);

  window.providerClosed = false;
  const controller = new AbortController();
  const stream = api.models.stream("demo", { messages, signal: controller.signal });
  assert.equal((await stream.next()).value, "remote-id");
  controller.abort();
  await assert.rejects(stream.next(), { name: "AbortError" });
  assert.equal(window.providerClosed, true);
  assert.throws(() => api.providers.register({ id: "fixture", stream() {} }), /already registered/);
  const catalogSizes = [];
  const unsubscribe = api.models.subscribe(() => catalogSizes.push(api.models.list().length));
  api.stopPlugin("test-models");
  assert.equal(api.models.list().length, 0);
  await assert.rejects(api.models.stream("demo", { messages }).next(), /Model is unavailable/);
  api.startPlugin("test-models");
  assert.equal(api.models.list().length, 1);
  unsubscribe();
  api.stopPlugin("test-models");
  assert.deepEqual(catalogSizes, [0, 1]);
});

test("external plugin manifests reject invalid paths, API versions, duplicate ids and syntax", (t) => {
  const manifest = pluginFixture(t);
  assert.throws(() => loadRuntimePlugins([manifest, manifest]), /duplicate plugin id/);
  assert.throws(() => loadRuntimePlugins([pluginFixture(t, { apiVersion: 2 })]), /expected apiVersion 1/);
  assert.throws(() => loadRuntimePlugins([pluginFixture(t, { entry: "../main.js" })]), /alongside the manifest/);
  assert.throws(() => loadRuntimePlugins([pluginFixture(t, {}, "const =")]), /Unexpected token/);
  for (const origin of ["http://example.test", "https://example.test/path", "https://example.test;",
    "https://*.example.test", "https://user@example.test"]) {
    assert.throws(() => loadRuntimePlugins([pluginFixture(t, { connectOrigins: [origin] })]), /Invalid connect origin/);
  }
  assert.throws(() => parseArgs(["audit-plugins", "--no-apply", "--load-plugin", manifest]), /requires apply/);
});

test("external plugin manifests expose validated native providers and models", (t) => {
  const nativeProvider = {
    name: "Local Gateway",
    baseUrl: "https://gateway.example/v1/",
    envKey: "GATEWAY_API_KEY",
    models: [{ id: "free-auto", title: "Free Auto" }],
  };
  const manifest = pluginFixture(t, { configKeys: ["GATEWAY_API_KEY"], nativeProvider });
  const [plugin] = loadRuntimePlugins([manifest]);
  assert.deepEqual(plugin.nativeProvider, {
    id: "test-models",
    name: "Local Gateway",
    baseUrl: "https://gateway.example/v1",
    wireApi: "responses",
    envKey: "GATEWAY_API_KEY",
  });
  assert.deepEqual(plugin.nativeModels, [
    { id: "free-auto", title: "Free Auto", providerId: "test-models" },
  ]);
  assert.throws(() => loadRuntimePlugins([
    manifest,
    pluginFixture(t, {
      id: "second-provider",
      configKeys: ["GATEWAY_API_KEY"],
      nativeProvider,
    }),
  ]), /unique across plugins/);
  assert.throws(() => loadRuntimePlugins([pluginFixture(t, {
    nativeProvider: { ...nativeProvider, baseUrl: "http://gateway.example/v1" },
    configKeys: ["GATEWAY_API_KEY"],
  })]), /HTTPS base URL/);
  assert.throws(() => loadRuntimePlugins([pluginFixture(t, {
    nativeProvider: { ...nativeProvider, envKey: "UNDECLARED_KEY" },
    configKeys: ["GATEWAY_API_KEY"],
  })]), /declared in configKeys/);
});
