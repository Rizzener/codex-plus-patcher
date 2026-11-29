const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { parseEnv } = require("node:util");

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
