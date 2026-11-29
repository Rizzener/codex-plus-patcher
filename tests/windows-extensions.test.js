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

test("Windows notification hook matches exactly one native composer anchor", () => {
  const [, transform] = patch.fileTransforms[1];
  const input = 'var e_=n("i5AJ");nw=(0,i.gh)(Q.PR),nb=';
  assert.match(transform(input), /notifications\.bind\(nw\.get\(CPXNT\.Id\)\)/);
  assert.throws(() => transform("other"), /Windows notification module/);
  assert.throws(() => transform(input + input), /Windows notification module/);
});

test("Windows DevTools preferences fail closed when the expected anchors change", () => {
  const [, transform] = patch.fileTransforms[3];
  const anchor = "devTools:this.options.allowDevtools";
  assert.equal(transform(anchor + ";" + anchor), "devTools:!0;devTools:!0");
  assert.throws(() => transform(anchor), /Unexpected Windows DevTools preference anchors/);
});
