(function () {
  const { CodexPlus, CodexPlusHost } = window;
  const pages = new Map();
  const route = (id) => "/settings/account#" + id;

  CodexPlus.ui.settings.registerAccountPage = (page) => {
    if (!/^[a-z][a-z0-9-]+$/.test(page.id) || pages.has(page.id) ||
        typeof page.render !== "function" || typeof page.title !== "string") {
      throw new Error("Invalid account settings page");
    }
    pages.set(page.id, { ...page });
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
