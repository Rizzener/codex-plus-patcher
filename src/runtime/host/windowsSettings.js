(function () {
  const { CodexPlus, CodexPlusHost } = window;
  const pages = new Map();
  const meters = new Map();
  const route = (id) => "/settings/account#" + id;

  CodexPlus.ui.settings.registerAccountPage = (page) => {
    if (!/^[a-z][a-z0-9-]+$/.test(page.id) || pages.has(page.id) ||
        typeof page.render !== "function" || typeof page.title !== "string") {
      throw new Error("Invalid account settings page");
    }
    pages.set(page.id, { ...page });
  };

  CodexPlus.ui.settings.registerUsageMeter = (id, component) => {
    if (meters.has(id) || typeof component !== "function") throw new Error("Invalid usage meter registration");
    meters.set(id, component);
  };

  function AccountLinks({ jsx, useLocation, useNavigate, Item, compact }) {
    const location = useLocation();
    const navigate = useNavigate();
    return [...pages.values()].map((page) => {
      const active = location.pathname === "/settings/account" && location.hash === "#" + page.id;
      return jsx(Item, {
        "aria-label": page.title,
        "aria-current": active ? "page" : undefined,
        icon: page.icon?.(jsx),
        isActive: active,
        hideLabel: compact,
        label: page.title,
        onClick: () => navigate(route(page.id)),
      }, page.id);
    });
  }

  CodexPlusHost.adapters.settingsPages = {
    usageRail(runtime, react, menu, navigate, nativeMeter) {
      if (meters.size === 0) return nativeMeter;
      const { jsx, Fragment } = runtime;
      return jsx(Fragment, { children: [nativeMeter, ...Array.from(meters, ([id, component]) => jsx(component, {
        jsx, react, Menu: menu, openSettings: () => navigate(route(id)),
      }, id))] });
    },
    links(jsx, useLocation, useNavigate, Item, group, compact) {
      return group === "account" && pages.size ? jsx(AccountLinks, { jsx, useLocation, useNavigate, Item, compact }) : null;
    },
    page(jsx, react, section, hash, nativePage) {
      const page = section === "account" && pages.get(hash.slice(1));
      if (!page) return nativePage;
      return page.component ??= () => jsx(page.render, { jsx, react });
    },
  };
})();
