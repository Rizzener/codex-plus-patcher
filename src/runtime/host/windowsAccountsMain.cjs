const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const { createAccountStore, validId } = require("./codex-plus-account-store.cjs");
const { readSavedAccountUsage, summarizeUsage } = require("./codex-plus-account-usage.cjs");

function protect(method, data) {
  // Owl omits Electron safeStorage; use Windows DPAPI with input over stdin.
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$result = [Security.Cryptography.ProtectedData]::${method}($data, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Write([Convert]::ToBase64String($result))`;
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const result = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64")], {
    input: data.toString("base64"), windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 10000,
  });
  if (!result.length) throw new Error("Windows account encryption returned no data");
  return Buffer.from(result.toString(), "base64");
}

const store = createAccountStore(path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), ".codex")), {
  encryptString: (value) => protect("Protect", Buffer.from(value)),
  decryptString: (value) => protect("Unprotect", value).toString(),
});
let getLocalConnection;
globalThis.__codexPlusBindAccountConnection = (getConnection) => {
  getLocalConnection = getConnection;
};

async function hasActiveThreads(connection) {
  let cursor;
  do {
    const page = await connection.sendAppServerRequest("thread/loaded/list", { cursor, limit: 20 });
    const threads = await Promise.all(page.data.map((threadId) =>
      connection.sendAppServerRequest("thread/read", { threadId, includeTurns: false })));
    if (threads.some(({ thread }) => thread.status?.type === "active")) return true;
    cursor = page.nextCursor;
  } while (cursor);
  return false;
}

async function switchAccount(action, id, expected) {
  const connection = getLocalConnection?.();
  if (connection?.getTransportKind() !== "stdio" || connection.getConnectionState() !== "connected") {
    return { ok: false };
  }
  if (await hasActiveThreads(connection)) return { ok: false, reason: "active-turn" };
  const transition = store.transition(action, id, expected);
  try {
    await connection.restart({ intent: "restart" });
    const { account, userId, workspaceRouting } = await connection.sendAppServerRequest("account/read", { refreshToken: false });
    const identity = transition.identity;
    const verifiedUser = identity?.userId && userId ? userId === identity.userId :
      Boolean(identity?.email) && account?.email?.toLowerCase() === identity.email.toLowerCase();
    const workspace = workspaceRouting?.chatgptAccountId;
    const matches = identity ? account?.type === "chatgpt" && verifiedUser &&
      (!workspace || !identity.workspace || workspace === identity.workspace) : account == null;
    if (!matches) throw new Error("App-server did not adopt the selected account");
  } catch {
    transition.rollback();
    await connection.restart({ intent: "restart" });
    return { ok: false };
  }
  return { ok: true };
}

let busy = false;
const savedUsageRequests = new Map();

function getSavedUsage(id) {
  if (savedUsageRequests.has(id)) return savedUsageRequests.get(id);
  const request = readSavedAccountUsage(store.usageIdentity(id), fetch)
    .finally(() => savedUsageRequests.delete(id));
  savedUsageRequests.set(id, request);
  return request;
}
ipcMain.handle("codex-plus:accounts", async (event, action, id) => {
  const frame = event.senderFrame;
  if (frame?.parent || frame?.url?.split(/[?#]/, 1)[0] !== "app://-/index.html") return { ok: false };
  let acquired = false;
  try {
    if (busy) return { ok: false, reason: "switching" };
    if (action === "usage") {
      if (!validId(id)) return { ok: false };
      if (store.activeId() !== id) return await getSavedUsage(id);
      const connection = getLocalConnection?.();
      if (connection?.getTransportKind() !== "stdio" ||
          connection.getConnectionState() !== "connected") return { ok: false };
      const data = await connection.sendAppServerRequest("account/rateLimits/read", { excludeResetCreditDetails: true },
        undefined, { timeoutMs: 5000 });
      if (busy || store.activeId() !== id) return { ok: false };
      const usage = data.rateLimitsByLimitId?.codex ?? data.rateLimits;
      return summarizeUsage([usage?.primary, usage?.secondary], usage?.planType, data.ordinaryUsageAllowed);
    }
    const state = store.list();
    if (action === "list") return { ok: true, ...state };

    const current = state.accounts.find((account) => account.active);
    const target = validId(id) && state.accounts.find((account) => account.id === id && !account.active);
    if (action === "remove" && (!target || id === state.restore)) return { ok: false };
    if (action === "switch" && !target) return { ok: false };
    if (action === "add" && !state.canAdd) return { ok: false };
    if (!["remove", "switch", "add"].includes(action)) return { ok: false };

    acquired = busy = true;
    if (action !== "remove") return await switchAccount(action, target ? id : null, current?.id ?? null);
    const win = BrowserWindow.fromWebContents(event.sender);
    const russian = app.getLocale().startsWith("ru");
    if (!win) return { ok: false };
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      title: "Codex Plus",
      message: russian ? "Удалить сохранённый аккаунт с этого компьютера?" : "Remove the saved account from this computer?",
      detail: target.email || target.name,
      buttons: russian ? ["Отмена", "Удалить"] : ["Cancel", "Remove"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1) return { ok: false, cancelled: true };
    store.remove(id);
    return { ok: true, ...store.list() };
  } catch {
    return { ok: false };
  } finally {
    if (acquired) busy = false;
  }
});
