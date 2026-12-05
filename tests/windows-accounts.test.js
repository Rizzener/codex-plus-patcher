const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { createAccountStore } = require("../src/runtime/host/windowsAccountStore.cjs");
const { readSavedAccountUsage } = require("../src/runtime/host/windowsAccountUsage.cjs");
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

test("Windows account features can opt in alongside the profile menu plugin", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-plus-account-plugins-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, "index.js"), "module.exports = {};");
  const manifest = { name: "Fixture", version: "1", apiVersion: 1, entry: "index.js" };
  const menuPath = path.join(directory, "menu.json");
  const pagePath = path.join(directory, "page.json");
  fs.writeFileSync(menuPath, JSON.stringify({ ...manifest, id: "profile-menu", nativeAccountSwitcher: true }));
  fs.writeFileSync(pagePath, JSON.stringify({ ...manifest, id: "account-page", nativeAccounts: true, nativeSettingsPages: true }));
  const [menu, page] = loadRuntimePlugins([menuPath, pagePath]);
  assert.equal(menu.nativeAccountSwitcher, true);
  assert.equal(page.nativeAccountSwitcher, false);
  assert.equal(page.nativeAccounts, true);
  const assets = windowsRuntimeAssets(page).map(([file]) => file);
  assert(assets.some((file) => file.endsWith("/host/windowsAccounts.js")));
  assert(assets.some((file) => file.endsWith("/host/windowsSettings.js")));
  assert(!windowsRuntimeAssets(menu).some(([file]) => file.endsWith("/host/windowsSettings.js")));
  fs.writeFileSync(pagePath, JSON.stringify({ ...manifest, id: "account-page", nativeSettingsPages: "true" }));
  assert.throws(() => loadRuntimePlugins([pagePath]), /must be booleans/);
});

test("Windows settings and account dispatch hooks require unique anchors", () => {
  const anchors = [
    ["function eq(e){var t,a,i,o,d},e.slug)}),null]},e.key)", /settingsPages[.]links/],
    ["let o=tz.Fu[s];", /settingsPages.page/],
    ["async function E(e,t,r,{afterConversationCreated:a,", /accounts.opening/],
    ["async function of(e,t){let n=e.observeRequest();try{", /accounts.beforeTurn/],
  ];
  [...patch.settingsPageTransforms, ...patch.accountDispatchTransforms].forEach(([, transform], index) => {
    const [anchor, replacement] = anchors[index];
    assert.match(transform(anchor), replacement);
    assert.throws(() => transform(""));
    assert.throws(() => transform(anchor + anchor));
  });
});

test("account routing pins a new thread and invokes affinity before a later native turn", async () => {
  const window = {
    CodexPlus: {},
    CodexPlusHost: { adapters: { pluginModels: { isPluginModel: (id) => id === "custom" } } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/runtime/host/windowsAccounts.js"), "utf8"), { window });
  const observed = [];
  window.CodexPlus.accounts.registerRouting({
    enabled: () => true,
    async select({ kind, threadId }) {
      observed.push(kind === "open" ? kind : threadId);
      if (kind === "open") return (id) => observed.push(id);
    },
  });
  const accounts = window.CodexPlusHost.adapters.accounts;
  const local = { getHostId: () => "local" };
  const operation = { request: {} };
  await accounts.opening(async (_scope, _host, _request, options) => {
    await options.afterConversationCreated("new-chat");
    await accounts.beforeTurn(local, "new-chat", operation);
    await assert.rejects(accounts.beforeTurn(local, "another-chat", operation), /Wait for the new chat/);
  }, [null, "local", {}, { afterConversationCreated: (id) => observed.push("native:" + id) }]);
  await accounts.beforeTurn(local, "new-chat", operation);
  await accounts.beforeTurn(local, "plugin-chat", { request: { model: "custom" } });
  assert.deepEqual(observed, ["open", "new-chat", "native:new-chat", "new-chat"]);
});

test("usage for a saved account reads its snapshot without changing the active account", async (t) => {
  const { home, store, signIn } = fixture(t);
  signIn("inactive", "inactive-revision", "saved-workspace");
  const [inactive] = store.list().accounts;
  signIn("active", "active-revision", "active-workspace");
  const auth = path.join(home, "auth.json");
  const before = fs.readFileSync(auth);
  const identity = store.usageIdentity(inactive.id);
  const usage = await readSavedAccountUsage(identity, async (url, options) => {
    assert.equal(url, "https://chatgpt.com/backend-api/wham/usage");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    assert.equal(options.headers["ChatGPT-Account-ID"], "saved-workspace");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    return Response.json({
      account_id: "saved-workspace",
      plan_type: "plus",
      rate_limit: {
        primary_window: { used_percent: 25, limit_window_seconds: 18000, reset_at: 1900000000 },
        secondary_window: { used_percent: 120, limit_window_seconds: 604800 },
      },
    });
  });
  assert.deepEqual(usage, { ok: true, plan: "plus", windows: [
    { minutes: 300, remaining: 75, resetsAt: 1900000000 },
    { minutes: 10080, remaining: 0, resetsAt: null },
  ] });
  assert.deepEqual(fs.readFileSync(auth), before);
});

test("saved usage distinguishes revoked sessions and rejects a mismatched workspace", async () => {
  const identity = { accessToken: "fixture", workspace: "saved-workspace" };
  const unauthorized = await readSavedAccountUsage(identity, async () => new Response(null, { status: 401 }));
  assert.deepEqual(unauthorized, { ok: false, reason: "sign-in-required" });
  const mismatched = await readSavedAccountUsage(identity,
    async () => Response.json({ plan_type: "plus", account_id: "other-workspace" }));
  assert.deepEqual(mismatched, { ok: false, reason: "usage-unavailable" });
  const withoutLimits = await readSavedAccountUsage(identity,
    async () => Response.json({ plan_type: "free", rate_limit: null }));
  assert.deepEqual(withoutLimits, { ok: true, plan: "free", windows: [] });
});

test("Windows usage rail hook preserves native usage and adds its opt-in meter", () => {
  const [, transform] = patch.usageRailTransforms[0];
  const anchor = "U=B[59],U}function X(e){";
  assert(transform(anchor).includes(".usageRail(a,s,u.Ab,H,U)"));
  assert.throws(() => transform(anchor + anchor));
  const window = { CodexPlus: { ui: { settings: {} } }, CodexPlusHost: { adapters: {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/runtime/host/windowsSettings.js"), "utf8"), { window });
  const adapter = window.CodexPlusHost.adapters.settingsPages;
  const native = {};
  const runtime = { jsx: (element, props) => ({ element, ...props }), Fragment: "fragment" };
  assert.equal(adapter.usageRail(runtime, null, null, null, native), native);
  function Meter() {}
  window.CodexPlus.ui.settings.registerUsageMeter("fixture", Meter);
  let page;
  const result = adapter.usageRail(runtime, null, null, (path) => { page = path; }, native);
  assert.equal(result.children[0], native);
  assert.equal(result.children[1].element, Meter);
  result.children[1].openSettings();
  assert.equal(page, "/settings/account#fixture");
});

test("saved Swarm accounts respect the provider's usage decision even with quota remaining", async () => {
  const identity = { accessToken: "fixture" };
  const lookup = (rateLimit, spent = false) => readSavedAccountUsage(identity, async () => Response.json({
    plan_type: "plus",
    spend_control: { reached: spent },
    rate_limit: {
      primary_window: { used_percent: 5, limit_window_seconds: 18000 },
      ...rateLimit,
    },
  }));
  assert.equal((await lookup({ allowed: true })).canExecute, true);
  assert.equal((await lookup({ allowed: false })).canExecute, false);
  assert.equal((await lookup({ allowed: true, limit_reached: true })).canExecute, false);
  assert.equal((await lookup({ allowed: true }, true)).canExecute, false);
  assert.equal((await lookup({})).canExecute, undefined);
});
