(function () {
  const { CodexPlus, CodexPlusHost } = window;
  let service = null;
  CodexPlusHost.adapters.notifications = {
    bind(value) {
      service = value;
    },
  };
  CodexPlus.notifications = {
    show(message, { type = "info", id } = {}) {
      if (!["info", "warning", "danger", "success"].includes(type)) throw new Error("Invalid notification type");
      if (typeof message !== "string" || !message.trim()) throw new Error("Notification message is required");
      if (typeof service?.[type] !== "function") throw new Error("Codex notifications are unavailable");
      return service[type](message, { ...(id ? { id } : {}), ...(type === "danger" ? {
        errorAnalytics: { toastId: "codex-plus-plugin-notification" },
      } : {}) });
    },
  };
})();
