const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { applyWindowsApp, replaceWindowsAsarIntegrity, replaceWindowsPayload } = require("../src/core/windows-app");
const { discoverRuntimePluginManifests } = require("../src/core/runtime-plugins");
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

test("the Windows model picker adds native models to Codex's regular option list", () => {
  const [, transform] = patch.fileTransforms[0];
  const anchor = "let eH=(0,f.uR)(er,et),e$=(0,f.MD)(ew,eH);";
  const result = transform(anchor);
  assert.match(result, /^\[er,el\]=window\.CodexPlusHost\.adapters\.pluginModels\.prepare\(er,el,et\);/);
  assert.match(result, /let eH=\(0,f\.uR\)\(er,et\),e\$=\(0,f\.MD\)\(ew,eH\);/);
  assert.throws(() => transform("other"), /Windows native model list/);
  assert.throws(() => transform(anchor + anchor), /Windows native model list/);
});

test("the alternate Windows Codex pickers pass their model options through the same adapter", () => {
  const pickers = [
    ["79584.107a308b22.js", "let eG=(0,f.uR)(et,el),eJ=(0,f.MD)(ey,eG);", "et,eo", "el"],
    ["899333.11d349e59b.js", "let eB=(0,f.uR)(es,et),eQ=(0,f.MD)(eb,eB);", "es,ea", "et"],
  ];
  for (const [file, anchor, lists, selected] of pickers) {
    const entry = patch.fileTransforms.find(([name]) => name.endsWith("/" + file));
    assert.ok(entry, file);
    const [, transform] = entry;
    const catalog = "let n9=eQ,te=n9?.find;let nJ=(0,ek.O)(M),nH=nJ?.selectedModelId??nz.model;" +
      "return nJ?.isAeon?nJ.selectModelAndReasoningEffort(op(e),l,t):n$(op(e),l,t,n)";
    const input = file.startsWith("79584.") ? anchor + catalog : anchor;
    const result = transform(input);
    assert.ok(result.startsWith(`[${lists}]=window.CodexPlusHost.adapters.pluginModels.prepare(${lists},${selected});` + anchor));
    if (input !== anchor) assert.match(result, /let n9=window\.CodexPlusHost\.adapters\.pluginModels\.catalog\(eQ,nR\),te=n9\?\.find/);
    assert.throws(() => transform(input + anchor), /Windows native model list/);
  }
});

test("the Windows request hooks map new threads and turns to native providers", () => {
  const [, transform] = patch.fileTransforms[1];
  const startAnchor = "config:I,threadSource:E,defaultFeatureOverrides:T,dynamicToolFeatureOverrides:A,personality:S,requestedHistoryMode:n";
  const turnAnchor = "let c=()=>{let n=H.request;return(";
  const openingAnchor = "g){t.assertActive();let _=null!=i&&";
  const createdAnchor = "Q,F,T??d,J));null!=P&&e.updateConversationState(ee";
  const result = transform([startAnchor, turnAnchor, openingAnchor, createdAnchor].join(";"));
  assert.match(result, /configForModel\(i\?\.settings\.model,I\)/);
  assert.match(result, /requestForModel\(H\.request,e\.getHostId\(\),t\)/);
  assert.match(result, /openingRequest\(n,e\.getHostId\(\)\)/);
  assert.match(result, /rememberOpenedThread\(n,e\.getHostId\(\),ee\)/);
  assert.throws(() => transform(turnAnchor), /Windows native thread provider/);
  assert.throws(() => transform(startAnchor + ";" + turnAnchor + turnAnchor), /Windows native turn provider/);
});

test("the Windows composer carries the selected model across dispatch and navigation", () => {
  const [, transform] = patch.fileTransforms.find(([file]) => file.endsWith("/992177.b0247e49de.js"));
  const dispatch = "let V=r,F,N={mode:V.mode";
  const created = "afterConversationCreated:null==M&&null==a?void 0:async r=>{null!=V.clientUserMessageId";
  const result = transform(dispatch + ";" + created);
  assert.match(result, /openingRequest\(r,t\)/);
  assert.match(result, /rememberOpenedThread\(V,t,r\)/);
  assert.throws(() => transform(dispatch), /Windows composer dispatch thread model/);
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

test("Windows updates replace the payload and keep the existing profile", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-update-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const target = path.join(base, "target");
  const stage = path.join(base, "stage");
  const files = ["ChatGPT.exe", "resources/app.asar", ".codex-plus-win32.json"];
  for (const dir of [target, stage]) {
    fs.mkdirSync(path.join(dir, "resources"), { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(dir, file), path.basename(dir));
  }
  const profileFile = path.join(target, ".codex-plus-profile", "settings.txt");
  fs.mkdirSync(path.dirname(profileFile));
  fs.writeFileSync(profileFile, "existing settings");

  assert.throws(() => replaceWindowsPayload(target, stage, {
    rename(from, to) {
      if (from === path.join(stage, "resources", "app.asar")) throw new Error("simulated update failure");
      fs.renameSync(from, to);
    },
  }), /simulated update failure/);
  for (const file of files) assert.equal(fs.readFileSync(path.join(target, file), "utf8"), "target");

  replaceWindowsPayload(target, stage);
  for (const file of files) assert.equal(fs.readFileSync(path.join(target, file), "utf8"), "stage");
  assert.equal(fs.readFileSync(profileFile, "utf8"), "existing settings");
});

test("Windows plugin discovery loads manifests from visible plugin directories only", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-plugins-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(discoverRuntimePluginManifests(path.join(root, "missing"), { optional: true }), []);
  for (const name of ["z-plugin", ".disabled", "a-plugin", "notes"]) {
    fs.mkdirSync(path.join(root, name));
    if (name !== "notes") fs.writeFileSync(path.join(root, name, "plugin.json"), "{}");
  }
  assert.deepEqual(discoverRuntimePluginManifests(root), [
    path.join(root, "a-plugin", "plugin.json"), path.join(root, "z-plugin", "plugin.json"),
  ]);
});
