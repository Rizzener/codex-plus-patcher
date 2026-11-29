const readline = require("node:readline/promises");

async function promptRunningCopyAction({ pids, input = process.stdin, output = process.stdout,
  createInterface = readline.createInterface } = {}) {
  if (!input.isTTY || !output.isTTY) {
    throw new Error("A patched Codex copy is already running. Run the patcher in a terminal to choose an action.");
  }
  output.write(`\nОбнаружен запущенный Codex Plus (PID ${pids.join(", ")}).\n`);
  output.write("  1. Запустить ещё один (без обновления, с тем же профилем)\n");
  output.write("  2. Закрыть активный, обновить и запустить (включая трей)\n");
  output.write("  0. Выход\n");
  output.write("Закрытие завершит процессы этой копии и может прервать активную операцию.\n");

  const prompt = createInterface({ input, output, terminal: true });
  try {
    while (true) {
      const answer = (await prompt.question("Выбор [1/2/0]: ")).trim().toLowerCase();
      if (answer === "1") return "launch";
      if (answer === "2") return "close-and-update";
      if (answer === "0" || answer === "q") return "exit";
      output.write("Введите 1, 2 или 0.\n");
    }
  } finally {
    prompt.close();
  }
}

module.exports = { promptRunningCopyAction };
