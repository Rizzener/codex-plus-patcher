(function () {
  const { CodexPlus, CodexPlusHost } = window;
  let profileEntries;
  CodexPlus.accounts = {
    async request(action, id) {
      try {
        return (await window.__codexPlusAccounts?.(action, id)) ?? { ok: false };
      } catch {
        return { ok: false };
      }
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
    profile(jsx, react, menu, submenu, props) {
      if (!profileEntries) return jsx(submenu, props);
      return jsx(ProfileMenu, { jsx, react, menu, submenu, props });
    },
  };
})();
