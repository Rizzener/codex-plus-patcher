(function () {
  const { CodexPlus } = window;
  const message = (en, ru) => document.documentElement.lang.toLowerCase().startsWith("ru") ? ru : en;

  function label(account) {
    return account.name || account.email || message("ChatGPT account", "Аккаунт ChatGPT");
  }

  function ProfileEntries({ jsx, react, Item, Separator, nativeEntries, keepNative, activeAvatar }) {
    const [state, setState] = react.useState(null);
    const [removing, setRemoving] = react.useState(false);
    const [error, setError] = react.useState(null);
    const [switching, setSwitching] = react.useState(false);
    react.useEffect(() => {
      let mounted = true;
      CodexPlus.accounts.request("list").then((result) => {
        if (mounted) setState(result);
      });
      return () => { mounted = false; };
    }, []);
    if (!state?.ok || (!state.canAdd && !state.accounts.length)) return nativeEntries;

    async function act(action, id) {
      if (switching) return;
      setError(null);
      setSwitching(true);
      const result = await CodexPlus.accounts.request(action, id);
      if (result.ok && action === "add") void showRestore();
      if (result.accounts) setState(result);
      else if (result.ok && action === "switch") setState(await CodexPlus.accounts.request("list"));
      if (!result.ok && !result.cancelled) setError(result.reason || "failed");
      setSwitching(false);
    }

    const entries = state.accounts.filter((account) => !removing || !account.active).map((account) =>
      jsx(Item, {
        disabled: account.active || switching,
        leftIcon: account.active ? activeAvatar : jsx("span", {
          "aria-hidden": "true",
          className: "flex size-5 items-center justify-center rounded-full bg-surface-elevated-primary text-xs",
          children: label(account).slice(0, 1).toUpperCase(),
        }),
        onSelect(event) {
          event.preventDefault();
          void act(removing ? "remove" : "switch", account.id);
        },
        children: jsx("span", { className: "flex min-w-0 flex-col", children: [
          jsx("span", { className: "truncate", children: label(account) + (account.active ? " ✓" : "") }, "name"),
          account.name && account.email && jsx("span", {
            className: "truncate text-xs text-tertiary", children: account.email,
          }, "email"),
        ] }),
      }, account.id));
    entries.push(jsx(Separator, {}, "actions"));
    const hasSaved = state.accounts.some((account) => !account.active);
    if (state.canAdd && !removing) entries.push(jsx(Item, {
      disabled: switching,
      onSelect(event) {
        event.preventDefault();
        void act("add");
      },
      children: message("+ Add account", "+ Добавить аккаунт"),
    }, "add"));
    if (hasSaved || removing) entries.push(jsx(Item, {
      onSelect(event) {
        event.preventDefault();
        setRemoving(!removing);
      },
      children: removing ? message("Back to accounts", "Назад к аккаунтам") :
        message("Remove a saved account…", "Удалить сохранённый аккаунт…"),
    }, "remove"));
    if (switching || error) entries.push(jsx(Item, {
      disabled: true,
      children: switching ? message("Switching accounts…", "Переключаем аккаунт…") :
        error === "active-turn" ? message("Wait for active tasks to finish.", "Дождитесь завершения активных задач.") :
        message("Couldn’t change accounts. Try again.", "Не удалось изменить аккаунт. Попробуйте снова."),
    }, "error"));
    return keepNative ? [...entries, jsx(Separator, {}, "native-separator"), ...nativeEntries] : entries;
  }

  async function showRestore() {
    if (location.search || document.getElementById("codex-plus-account-restore")) return;
    const state = await CodexPlus.accounts.request("list");
    if (state.reason === "switching") {
      setTimeout(showRestore, 500);
      return;
    }
    if (!state.restore) return;
    if (document.getElementById("codex-plus-account-restore")) return;
    const button = document.createElement("button");
    button.id = "codex-plus-account-restore";
    button.type = "button";
    button.className = "fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-surface-elevated-secondary px-3 py-2 text-sm text-default ring-1 ring-border";
    button.textContent = message("Return to previous account", "Вернуться в предыдущий аккаунт");
    button.onclick = async () => {
      button.disabled = true;
      const result = await CodexPlus.accounts.request("switch", state.restore);
      if (!result.ok && !result.cancelled) {
        button.textContent = message("Couldn’t restore account. Retry", "Не удалось вернуться. Повторить");
      }
      button.disabled = result.ok;
    };
    document.body.append(button);
    const timer = setInterval(async () => {
      const result = await CodexPlus.accounts.request("list");
      if (!result.ok || result.restore) return;
      clearInterval(timer);
      button.remove();
    }, 3000);
  }

  CodexPlus.registerPlugin({
    id: "windowsAccounts",
    required: true,
    start() {
      CodexPlus.accounts.ProfileEntries = ProfileEntries;
      document.addEventListener("DOMContentLoaded", showRestore, { once: true });
    },
  });
})();
