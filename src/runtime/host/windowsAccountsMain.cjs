const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const { createAccountStore, validId } = require("./codex-plus-account-store.cjs");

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
const switchArgument = "--codex-plus-account-transition=";
const transitionArg = process.argv.find((arg) => arg.startsWith(switchArgument));
if (transitionArg) process.argv.splice(process.argv.indexOf(transitionArg), 1);

function translate(en, ru) {
  return app.getLocale().startsWith("ru") ? ru : en;
}

globalThis.__codexPlusAccountStartup = () => {
  if (!transitionArg) return;
  try {
    const [action, id, expected] = JSON.parse(Buffer.from(transitionArg.slice(switchArgument.length), "base64url").toString());
    store.transition(action, id, expected);
  } catch {
    dialog.showErrorBox("Codex Plus", translate("Couldn’t change accounts. Codex will start with its current sign-in.",
      "Не удалось переключить аккаунт. Codex запустится с текущей авторизацией."));
  }
};

let busy = false;
ipcMain.handle("codex-plus:accounts", async (event, action, id) => {
  const frame = event.senderFrame;
  if (frame?.parent || frame?.url?.split(/[?#]/, 1)[0] !== "app://-/index.html") return { ok: false };
  let acquired = false;
  try {
    const state = store.list();
    if (action === "list") return { ok: true, ...state };
    if (busy) return { ok: false };

    const current = state.accounts.find((account) => account.active);
    const target = validId(id) && state.accounts.find((account) => account.id === id && !account.active);
    if (action === "remove" && (!target || id === state.restore)) return { ok: false };
    if (action === "switch" && !target) return { ok: false };
    if (action === "add" && !state.canAdd) return { ok: false };
    if (!["remove", "switch", "add"].includes(action)) return { ok: false };

    acquired = busy = true;
    const win = BrowserWindow.fromWebContents(event.sender);
    const russian = app.getLocale().startsWith("ru");
    const remove = action === "remove";
    if (!win) return { ok: false };
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      title: "Codex Plus",
      message: remove
        ? (russian ? "Удалить сохранённый аккаунт с этого компьютера?" : "Remove the saved account from this computer?")
        : (russian ? "Перезапустить Codex для смены аккаунта?" : "Restart Codex to change accounts?"),
      detail: remove
        ? (target.email || target.name)
        : (russian ? "Дождитесь завершения активных задач перед перезапуском." : "Wait for active tasks to finish before restarting."),
      buttons: russian ? ["Отмена", remove ? "Удалить" : "Перезапустить"] : ["Cancel", remove ? "Remove" : "Restart"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1) return { ok: false, cancelled: true };
    if (remove) {
      store.remove(id);
      return { ok: true, ...store.list() };
    }
    scheduleRestart(action, target ? id : null, current?.id ?? null);
    return { ok: true };
  } catch {
    return { ok: false };
  } finally {
    if (acquired) busy = false;
  }
});

let restartListener;
function scheduleRestart(action, id, expected) {
  if (restartListener) throw new Error("Already restarting");
  const transition = switchArgument + Buffer.from(JSON.stringify([action, id, expected])).toString("base64url");
  restartListener = () => app.relaunch({ args: [...process.argv.slice(1), transition] });
  const listener = restartListener;
  app.once("will-quit", listener);
  setTimeout(() => app.quit(), 50);
  // A window can cancel app.quit. A later unrelated quit must not switch accounts.
  setTimeout(() => {
    app.off("will-quit", listener);
    restartListener = null;
  }, 10000).unref();
}
