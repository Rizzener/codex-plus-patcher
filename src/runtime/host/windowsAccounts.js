(function () {
  const { CodexPlus, CodexPlusHost } = window;
  let profileEntries;
  let routing;
  let opening = false;
  let openingThread;
  CodexPlus.accounts = {
    async request(action, id) {
      try {
        return (await window.__codexPlusAccounts?.(action, id)) ?? { ok: false };
      } catch {
        return { ok: false };
      }
    },
    registerRouting(policy) {
      if (routing || typeof policy?.select !== "function" || typeof policy?.enabled !== "function") throw new Error("Invalid account routing policy");
      routing = policy;
    },
    registerProfileEntries(component) {
      if (profileEntries || typeof component !== "function") throw new Error("Invalid profile menu registration");
      profileEntries = component;
    },
  };

  function ProfileMenu({ jsx, react, menu, submenu, props }) {
    const [open, setOpen] = react.useState(false);
    const { Item, Separator } = menu;
    return jsx(submenu, {
      ...props,
      disabled: false,
      onOpenChange(value) {
        props.onOpenChange(value);
        setOpen(value);
      },
      children: open ? jsx(profileEntries, {
        react, jsx, Item, Separator, nativeEntries: props.children,
        keepNative: !props.disabled,
        activeAvatar: props.workspaceIdentity.icon,
      }) : props.children,
    });
  }

  CodexPlusHost.adapters.accounts = {
    async opening(dispatch, args) {
      const [, host, request, options] = args;
      const model = request.collaborationMode?.settings?.model;
      if (!routing?.enabled() || host !== "local" || request.sideConversation || request.mode === "durable" ||
          request.threadStartKind === "aeon" || window.CodexPlusHost.adapters.pluginModels.isPluginModel(model)) {
        return dispatch(...args);
      }
      if (opening) throw new Error("Wait for the current chat to open before starting another.");
      opening = true;
      try {
        const remember = await routing.select({ kind: "open" });
        if (remember) {
          args[3] = { ...options, async afterConversationCreated(id) {
            openingThread = id;
            remember(id);
            return options?.afterConversationCreated?.(id);
          } };
        }
        return await dispatch(...args);
      } finally {
        openingThread = undefined;
        opening = false;
      }
    },
    async beforeTurn(manager, threadId, operation) {
      if (!routing?.enabled() || manager.getHostId() !== "local") return;
      const request = operation.request;
      const model = request.model ?? request.collaborationMode?.settings?.model;
      if (window.CodexPlusHost.adapters.pluginModels.isPluginModel(model)) return;
      if (opening) {
        if (threadId === openingThread) return;
        throw new Error("Wait for the new chat to open before sending another message.");
      }
      await routing.select({ kind: "turn", threadId });
    },
    profile(jsx, react, menu, submenu, props) {
      if (!profileEntries) return jsx(submenu, props);
      return jsx(ProfileMenu, { jsx, react, menu, submenu, props });
    },
  };
})();
