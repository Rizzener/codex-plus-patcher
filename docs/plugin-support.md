# Runtime Plugin Support

Codex Plus ships a small runtime under `webview/assets/codex-plus/`. Built-in
runtime plugins own readable feature behavior. Versioned patches add those
assets and install the Codex host hooks needed by the plugins.

Built-in and explicitly selected local plugins are packaged as runtime assets.
Plugin distribution is manual today. A third-party plugin marketplace could
use the same manifest format.

For the layer rules that keep plugins, public APIs, host adapters, and patch
hooks separate, see [Plugin Architecture](plugin-architecture.md).
For route context, virtual conversations, sidebar sections, composer control,
and file-tab APIs, see [Host Plugin APIs](host-plugin-apis.md).

## Local Plugins

On Windows, `apply` discovers manifests at `plugins/<plugin-id>/plugin.json`
by default and updates the same Codex copy while preserving its profile.
`--plugins-dir` selects a different collection. Move a plugin out of the
collection to remove it on the next apply.

Pass `--load-plugin /path/to/plugin.json` to `apply` or to the macOS
`audit-plugins` command with patch application enabled. Repeat the flag for multiple plugins. Apply
again to update the packaged code. Omit the flag on the next apply to remove
the plugin from the copied app.

```json
{
  "id": "example-models",
  "name": "Example Models",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "main.js",
  "connectOrigins": ["http://127.0.0.1:8080"]
}
```

Use a unique lowercase hyphen-separated ID. Bundle the entry as a single
renderer JavaScript file next to the manifest. Assign the plugin definition to
`module.exports`. The loader supplies identity from the manifest and starts
the plugin after the built-in runtime loads. `start(api)` and `stop(api)` are
synchronous. Commands and provider streams can run asynchronously. Use only
trusted plugin source since it runs in the app renderer with access to its page
and exposed APIs.

`apply --dry-run` validates the manifest and entry syntax and reports the
bundled paths on a supported source. `audit-plugins --load-plugin ...` checks
that the plugin actually starts. Renderer startup failures are also recorded
as `plugin.loadError` in `CodexPlus.diagnostics.snapshot()`.
On Windows, use `launch-dev --remote-debugging-port 9236` and inspect
`CodexPlus.plugins.list()` and `CodexPlus.models.list()` in the renderer.

`connectOrigins` is optional. It adds the listed origins to the copied app's
renderer `connect-src` policy so plugin code can call them with `fetch`.
Use an exact HTTPS origin or an HTTP loopback origin including any non-default
port. The provider server still needs to allow CORS from the app renderer.

On the Windows port, declare optional `configKeys` in the manifest to make
those names available from the `.env` file beside the manifest. Read a value
with `await api.pluginConfig.get(pluginId, key)`. The app reads the file when
requested, so editing it takes effect on the next request. The ASAR contains
the file path and allowed names. The local `.env` holds the values.

### OmniRoute Free Auto

Copy `plugins/omniroute-free-auto/.env.example` to `.env` in the same directory
and set `OMNIROUTE_API_KEY`. Build and run the Windows copy from PowerShell:

```powershell
node src/cli.js apply
node src/cli.js launch-dev
```

Open the full model list in a new Codex chat and select **Free Auto** under
**Plugin models**.

### Models And Providers

A provider supplies an async iterable of text chunks. Model IDs are unique
within the renderer. A model can map its local ID to a distinct provider model
ID. This example registers a local echo model for testing a plugin flow.

```js
let disposeProvider;

module.exports = {
  start(api) {
    disposeProvider = api.providers.register({
      id: "example",
      async *stream({ model, messages, signal }) {
        signal?.throwIfAborted();
        const text = messages.at(-1)?.content ?? "";
        yield `${model}: `;
        yield text;
      },
    });
    api.models.register({
      id: "example-echo",
      title: "Echo",
      providerId: "example",
      providerModel: "echo",
    });
  },
  stop() {
    disposeProvider?.();
  },
};
```

`api.models.list()` returns model descriptors. Pass conversation messages and
an optional `AbortSignal` to `api.models.stream("example-echo", { messages, signal })`
and consume the result with `for await`. Providers should pass the signal through
to their transport and honor cancellation while waiting for chunks. Both
registration methods return disposal functions. Disposing a provider removes
its models from the catalog and prevents new requests through it.
`api.models.subscribe(listener)` observes catalog changes and returns a function
that removes the listener.

A plugin can connect the catalog and stream to its own conversation surface
through [Virtual Conversations and Composer Control](host-plugin-apis.md).
On supported Windows builds, Codex adds the catalog to the model picker on its
new-chat screen. The native composer routes text to the selected plugin model
and shows its streamed reply above the composer. Switching models or leaving
that screen ends the plugin conversation.

## Boundary

- Runtime plugins own feature intent, UI bodies, CSS, settings, commands, and
  formatting helpers.
- The plugin manager owns registration, dispatch, local storage, styles, and
  lifecycle.
- Versioned patches own exact Codex version metadata, exact minified anchors,
  host dependency wiring, and the smallest host-surface calls needed by plugins.
- Host surfaces are generic. Patches should call APIs such as
  `CodexPlus.ui.commands.renderMenuItems(...)`, not feature-specific helpers.

## Runtime Globals

- `window.CodexPlus` exposes the runtime API used by built-in plugins.
- `window.CodexPlusHost` is the bridge for host-provided modules and native
  requests.

Plugins are declared with `CodexPlus.definePlugin(...)` and installed with
`CodexPlus.registerPlugin(...)`:

```js
CodexPlus.registerPlugin(
  CodexPlus.definePlugin({
    id: "sidebarNameBlur",
    name: "Sidebar Name Blur",
    required: true,
    commands: [],
    settings: {},
    styles: "",
    exports: {},
    start(api) {},
    stop(api) {},
  }),
);
```

The supported plugin fields are:

- `id`, `name`, and `description`
- `required` or `enabledByDefault`
- `settings`
- `commands`
- `styles`
- `patches`
- `exports`
- `start(api)` and `stop(api)`

Plugin code should not know minified Codex component names.

## Generic Host Surfaces

Versioned patches should install these generic surfaces and pass Codex host
dependencies through `deps` objects. Plugins decide what to render or decorate.

### Commands

Plugins declare command metadata and run behavior:

```js
commands: [
  {
    id: "codexPlusToggleSidebarNameBlur",
    title: "Toggle sidebar blur",
    description: "Blur or show sidebar chat and project names",
    menu: { groups: ["suggested", "panels"] },
    palette: { enabled: true, keywords: ["privacy", "blur"] },
    shortcut: { defaultKeybindings: [] },
    run() {
      toggleBlur();
    },
  },
]
```

Host patches render and expose commands through:

- `CodexPlus.ui.commands.renderMenuItems({ group, deps, close })`
- `CodexPlus.ui.commands.commandMetadata()`

### Settings

Plugins register appearance rows with
`CodexPlus.ui.settings.appearance.addRow(...)`. Rows can carry a `render(deps)`
function for custom controls.

Host patches render those rows through:

- `CodexPlus.ui.settings.appearance.renderRows({ deps, variant, section })`

Plugins own setting labels, validation, storage behavior, and row bodies.

### Sidebar, Messages, And Composer

Plugins contribute props, data attributes, and styles with decorators:

- `CodexPlus.ui.sidebar.decorateProjectRow(fn)`
- `CodexPlus.ui.sidebar.decorateThreadRow(fn)`
- `CodexPlus.ui.message.decorateUserBubble(fn)`
- `CodexPlus.ui.composer.decorateSurface(fn)`

Host patches aggregate those decorators through:

- `CodexPlus.ui.sidebar.projectRowProps(props)`
- `CodexPlus.ui.sidebar.threadRowProps(props)`
- `CodexPlus.ui.sidebar.mergeDataAttributes(base, extra)`
- `CodexPlus.ui.message.userBubbleProps(props)`
- `CodexPlus.ui.composer.surfaceProps(props)`

Styles should target Codex Plus data attributes installed by these generic host
surfaces.

### Thread Header

Plugins can add compact thread-header accessories with:

- `CodexPlus.ui.threadHeader.addAccessory(fn)`

Host patches call:

- `CodexPlus.ui.threadHeader.renderAccessories({ context, deps })`

The current header context includes the active `cwd` and `hostId` when Codex
exposes them for the visible route. Accessories should render nothing when
metadata is missing.

### Review

Plugins wrap or extend the Review body with:

- `CodexPlus.ui.review.wrapBody(wrapper)`

Host patches call:

- `CodexPlus.ui.review.renderBody({ props, deps, defaultBody })`

The patch passes Codex Review dependencies and the upstream default body. The
plugin owns nested repository grouping, branch pickers, warnings, debug UI, and
diff rendering.

### Diagnostics And About

Diagnostic plugins register error-boundary renderers with:

- `CodexPlus.ui.errors.decorateBoundary(fn)`

Host patches call:

- `CodexPlus.ui.errors.renderDetails({ jsx, error, componentStack })`

About metadata is owned by `aboutMetadata`. The Electron/main-process patch may
require the plugin-owned asset and call its exported payload builders, but the
copy, disclaimer, build-info lines, and styles belong to the plugin.

### Native Requests

`CodexPlus.native.request(method, params)` forwards to host or worker-backed
requests exposed by Codex Plus patches. Current public methods are:

- `CodexPlus.native.request("devtools/open")`
- `CodexPlus.native.request("repository-targets", params)`
- `CodexPlus.native.request("codex-plus-trace", params)`

Worker patches should only allowlist and delegate.

### Native Menus

Plugins can add native application menu items with:

```js
CodexPlus.nativeMenus.registerItem({
  id: "codexPlusOpenDevTools",
  menuId: "view-menu",
  afterLabel: "Find",
  label: "Open Developer Tools",
  nativeRequest: { method: "devtools/open" },
});
```

The runtime forwards menu registrations through
`CodexPlus.native.request("native-menu/register-item", item)`. The main-process
patch owns insertion into Electron menus, reapplying registered items after menu
refreshes, and dispatching allowed native requests when a menu item is clicked.
Use `afterId` when the target item has a stable id; use `afterLabel` for
upstream menu items that are only labeled in the native template.

## Built-In Plugins

- `aboutMetadata`
- `nestedRepositories`
- `diagnosticErrors`
- `userBubbleColors`
- `projectColors`
- `projectPathHeader`
- `sidebarNameBlur`
- `devTools`

## Patch Rules

A patch is acceptable if it:

- adds a runtime asset;
- imports or requires a runtime/plugin module;
- exposes Codex host dependencies to `CodexPlus`;
- adds a stable data marker;
- calls a generic `CodexPlus.ui.*`, `CodexPlus.commands.*`, or
  `CodexPlus.native.*` host method.

A patch is suspicious if it:

- contains feature-specific UI body text;
- contains CSS beyond a tiny host marker;
- contains plugin-specific render logic;
- knows a plugin ID and a host component at the same time;
- constructs a business command or menu item directly;
- rewrites React compiler cache branches or cache sizes.

New feature work should prefer adding or extending a generic runtime surface
first, then hook that surface into Codex core with the smallest versioned patch
needed. Avoid placing large feature bodies directly in minified transform
strings when a reusable plugin interface can carry the behavior.
