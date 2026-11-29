const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { closeWindowsAppProcesses, windowsAppProcessIds } = require("../src/core/windows-app");
const { promptRunningCopyAction } = require("../src/core/windows-launcher-menu");

test("Windows process discovery returns unique main-process IDs for the exact target", () => {
  const target = path.join("codex", "Codex Plus-win32");
  const pids = windowsAppProcessIds(target, {
    execute(executable, args, options) {
      assert.equal(executable, "powershell.exe");
      assert.ok(args.includes("-NonInteractive"));
      assert.equal(options.env.CODEX_PLUS_TARGET_EXECUTABLE, path.resolve(target, "ChatGPT.exe"));
      return "[91240,91241,91240]";
    },
  });
  assert.deepEqual(pids, [91240, 91241]);
});

test("closing a patched copy terminates only its target process tree and waits for exit", async () => {
  const snapshots = [[91240, 91241], [91241], []];
  const killed = [];
  const closed = await closeWindowsAppProcesses("target", {
    findProcessIds: () => snapshots.shift() || [],
    killProcess: (pid) => killed.push(pid),
    sleep: async () => {},
  });
  assert.deepEqual(killed, [91240, 91241]);
  assert.deepEqual(closed, [91240, 91241]);
});

test("the active-copy TUI offers launch, close-and-update, and exit actions", async () => {
  const answers = ["invalid", "2"];
  const output = { isTTY: true, value: "", write(value) { this.value += value; } };
  const input = { isTTY: true };
  let closed = false;
  const action = await promptRunningCopyAction({
    pids: [91240], input, output,
    createInterface: () => ({
      async question() { return answers.shift(); },
      close() { closed = true; },
    }),
  });
  assert.equal(action, "close-and-update");
  assert.match(output.value, /1\. Запустить ещё один/);
  assert.match(output.value, /2\. Закрыть активный, обновить и запустить \(включая трей\)/);
  assert.match(output.value, /может прервать активную операцию/);
  assert.match(output.value, /Введите 1, 2 или 0/);
  assert.equal(closed, true);
});

test("the active-copy TUI can launch without updating, exit, and refuses non-interactive use", async () => {
  const answer = async (value) => {
    let closed = false;
    const action = await promptRunningCopyAction({
      pids: [91240], input: { isTTY: true }, output: { isTTY: true, write() {} },
      createInterface: () => ({ async question() { return value; }, close() { closed = true; } }),
    });
    assert.equal(closed, true);
    return action;
  };
  assert.equal(await answer("1"), "launch");
  assert.equal(await answer("q"), "exit");
  await assert.rejects(promptRunningCopyAction({
    pids: [91240], input: { isTTY: false }, output: { isTTY: false, write() {} },
  }), /Run the patcher in a terminal/);
});
