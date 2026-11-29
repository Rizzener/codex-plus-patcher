const { app, ipcMain } = require("electron");

ipcMain.handle("codex-plus:devtools", (event) => {
  if (event.senderFrame?.parent || !event.senderFrame?.url?.startsWith("app://-/")) return false;
  const contents = event.sender;
  if (contents.isDevToolsOpened()) contents.closeDevTools();
  else contents.openDevTools({ mode: "detach" });
  return true;
});

app.on("web-contents-created", (_event, contents) => {
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat) return;
    const key = String(input.key).toLowerCase();
    if (key !== "f12" && !(key === "i" && input.control && input.shift && !input.alt && !input.meta)) return;
    if (!contents.getURL().startsWith("app://-/")) return;
    event.preventDefault();
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else contents.openDevTools({ mode: "detach" });
  });
});
