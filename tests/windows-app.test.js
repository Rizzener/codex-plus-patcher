const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { applyWindowsApp, replaceWindowsAsarIntegrity } = require("../src/core/windows-app");
const patch = require("../src/patches/windows/26.1117.41037-29803");

test("the Windows executable embeds the new ASAR header hash in one integrity resource", () => {
  const oldHash = "a".repeat(64);
  const newHash = "b".repeat(64);
  const resource = JSON.stringify([{ file: "resources\\app.asar", alg: "SHA256", value: oldHash }]);
  const executable = Buffer.from(`prefix${resource}suffix${oldHash}`);
  const patched = replaceWindowsAsarIntegrity(executable, oldHash, newHash);
  assert.equal(patched.length, executable.length);
  assert.equal(patched.toString(), `prefix${resource.replace(oldHash, newHash)}suffix${oldHash}`);
  assert.equal(executable.toString(), `prefix${resource}suffix${oldHash}`);
  assert.throws(() => replaceWindowsAsarIntegrity(Buffer.from(resource + resource), oldHash, newHash), /unique/);
  assert.throws(() => replaceWindowsAsarIntegrity(Buffer.from("no resource"), oldHash, newHash), /unique/);
});

test("the Windows renderer hook adds the runtime and extends only connect-src", () => {
  const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'self'"><title>ChatGPT</title>`;
  const result = patch.patchHtml(html, ["http://127.0.0.1:8080"]);
  assert.match(result, /script-src 'self'; connect-src 'self' http:\/\/127\.0\.0\.1:8080/);
  assert.match(result, /<title>ChatGPT<\/title><script src="\.\/assets\/codex-plus\/runtime\.js"><\/script>/);
  assert.throws(() => patch.patchHtml("<title>Unknown</title>"), /Windows runtime entry point/);
});

test("the Windows model picker adds plugin items only to the full model list", () => {
  const [, transform] = patch.fileTransforms[0];
  const compact = "children:[F,W,q]";
  const advanced = "children:[ev,ey.beforeModels,X,$,J,ee,th,et,S,en,ey.extras]";
  const result = transform(`{${compact}} {${advanced}}`);
  assert.ok(result.startsWith(`{${compact}}`));
  assert.equal(result.match(/pluginModels\.Options/g).length, 1);
  assert.equal(result.match(/Item:c\.ms\.Item/g).length, 1);
  assert.throws(() => transform(`{${compact}}`), /Windows model list/);
  assert.throws(() => transform(`{${advanced}} {${advanced}}`), /Windows model list/);
});

test("Windows applies reject a nested target through an alias before touching the source", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-source-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const source = path.join(base, "source");
  const alias = path.join(base, "alias");
  fs.mkdirSync(source);
  fs.symlinkSync(source, alias, "junction");
  assert.throws(() => applyWindowsApp({
    sourceApp: source,
    targetApp: path.join(alias, "missing-parent", "target"),
  }), /outside the source app/);
  assert.deepEqual(fs.readdirSync(source), []);
});
