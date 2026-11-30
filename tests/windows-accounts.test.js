const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createAccountStore } = require("../src/runtime/host/windowsAccountStore.cjs");
const { loadRuntimePlugins } = require("../src/core/runtime-plugins");
const { windowsRuntimeAssets } = require("../src/runtime/assets");
const patch = require("../src/patches/windows/26.1117.41037-29803");

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-accounts-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const encryption = {
    encryptString: (value) => Buffer.from(value).reverse(),
    decryptString: (value) => Buffer.from(value).reverse().toString(),
  };
  const store = createAccountStore(home, encryption);
  const authPath = path.join(home, "auth.json");
  function signIn(user, revision, account = "personal") {
    const claims = Buffer.from(JSON.stringify({ sub: user, name: user, email: `${user}@example.test` })).toString("base64url");
    const credentials = JSON.stringify({
      auth_mode: "chatgpt",
      tokens: { id_token: `header.${claims}.signature`, account_id: account, access_token: "fixture", refresh_token: revision },
    });
    fs.writeFileSync(authPath, credentials);
    return credentials;
  }
  return { home, store, signIn, authPath };
}

test("add, cancel, and switch preserve both accounts and the latest native credentials", (t) => {
  const { home, store, signIn, authPath } = fixture(t);
  const first = signIn("first", "original");
  const [a] = store.list().accounts;
  assert.deepEqual(Object.keys(a).sort(), ["active", "email", "id", "name"]);
  assert.equal(fs.readFileSync(authPath, "utf8"), first);
  assert.equal(fs.existsSync(path.join(home, "accounts", `${a.id}.json`)), true);
  store.transition("add", null, a.id);
  assert.equal(fs.existsSync(authPath), false);
  assert.equal(store.list().restore, a.id);
  store.transition("switch", a.id, null);
  assert.equal(fs.readFileSync(authPath, "utf8"), first);
  store.transition("add", null, a.id);
  signIn("second", "original");
  const state = store.list();
  const [b] = state.accounts;
  assert.equal(b.name, "second");
  assert.equal(state.restore, null);
  assert.equal(fs.existsSync(path.join(home, "accounts", `${b.id}.json`)), true);
  const secondRefreshed = signIn("second", "refreshed");
  store.transition("switch", a.id, b.id);
  assert.equal(fs.readFileSync(authPath, "utf8"), first);
  store.transition("switch", b.id, a.id);
  assert.equal(fs.readFileSync(authPath, "utf8"), secondRefreshed);
  const snapshot = fs.readFileSync(path.join(home, "accounts", `${b.id}.json`), "utf8");
  assert.doesNotMatch(snapshot, /refresh_token|second@example\.test/);
  assert.throws(() => store.remove(b.id), /in use/);
  store.remove(a.id);
  assert.deepEqual(store.list().accounts.map(({ id }) => id), [b.id]);
});

test("failed or stale transitions preserve the current auth file", (t) => {
  const { store, signIn, authPath } = fixture(t);
  signIn("user", "original");
  const [a] = store.list().accounts;
  const next = signIn("user", "different workspace", "team");
  assert.throws(() => store.transition("add", null, a.id), /changed before the switch/);
  const [b] = store.list().accounts;
  assert.throws(() => store.transition("switch", "../auth", b.id), /Invalid saved account ID/);
  assert.throws(() => store.transition("switch", "0".repeat(64), b.id), /unavailable/);
  assert.equal(fs.readFileSync(authPath, "utf8"), next);
  fs.writeFileSync(authPath, JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "fixture" }));
  assert.deepEqual(store.list(), { accounts: [], canAdd: false, restore: null });
});

test("the Windows account bridge is opt-in and loaded before the external renderer plugin", (t) => {
  const { home } = fixture(t);
  const manifest = path.join(home, "plugin.json");
  fs.writeFileSync(path.join(home, "index.js"), "module.exports = {};");
  const descriptor = { id: "windows-accounts", name: "Accounts", version: "1.0.0", apiVersion: 1, entry: "index.js" };
  for (const enabled of [false, true]) {
    fs.writeFileSync(manifest, JSON.stringify({ ...descriptor, ...(enabled ? { nativeAccountSwitcher: true } : {}) }));
    const [plugin] = loadRuntimePlugins([manifest]);
    assert.equal(plugin.nativeAccountSwitcher, enabled);
    const files = windowsRuntimeAssets({ nativeAccountSwitcher: plugin.nativeAccountSwitcher }).map(([file]) => file);
    assert.equal(files.some((file) => file.endsWith("/host/windowsAccounts.js")), enabled);
    assert(!files.some((file) => file.endsWith("/plugins/windowsAccounts.js")));
  }
  fs.writeFileSync(manifest, JSON.stringify({ ...descriptor, nativeAccountSwitcher: "true" }));
  assert.throws(() => loadRuntimePlugins([manifest]), /nativeAccountSwitcher must be a boolean/);
});

test("a failed live switch can restore the preceding file and pending sign-in", (t) => {
  const { store, signIn, authPath } = fixture(t);
  const first = signIn("first", "original");
  const [a] = store.list().accounts;
  const adding = store.transition("add", null, a.id);
  assert.equal(adding.identity, null);
  adding.rollback();
  assert.equal(fs.readFileSync(authPath, "utf8"), first);
  assert.equal(store.list().restore, null);

  store.transition("add", null, a.id);
  const second = signIn("second", "original");
  const [b] = store.list().accounts;
  const switching = store.transition("switch", a.id, b.id);
  assert.equal(switching.identity.id, a.id);
  switching.rollback();
  assert.equal(fs.readFileSync(authPath, "utf8"), second);
});

test("Windows account hooks require the exact native submenu and local server lifecycle anchors", () => {
  const [, bind] = patch.accountTransforms.find(([file]) => file.includes("916-"));
  const [, profile] = patch.accountTransforms.find(([file]) => file.includes("811343"));
  const lifecycle = 'this.connections=e,this.applicationNetwork=t}async restart(e){await this.connections.getConnection(e).restart({intent:"restart"})}';
  const menuSource = 'eV=a("TzfR");function ez(){h=(0,n.jsxs)(V,{disabled:z,onOpenChange:i,workspaceIdentity:d,children:[u,$,m,p]})}';
  assert.match(bind(lifecycle), /__codexPlusBindAccountConnection\(\(\)=>e.getConnection\(ox.n\)\)/);
  assert.match(profile(menuSource), /h=CPXProfile\(V,/);
  assert.throws(() => bind(lifecycle.repeat(2)));
  assert.throws(() => profile(menuSource.replace("workspaceIdentity", "profile")));
});
