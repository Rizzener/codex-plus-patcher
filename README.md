# Codex Plus Patcher

`codex-plus-patcher` creates a local patched desktop app from an installed OpenAI app by applying version-checked ASAR patch queues. `ChatGPT.app` is the primary source and produces `ChatGPT Plus.app`; `Codex.app` is still supported during the transition period and produces `Codex Plus.app`. It does not ship OpenAI app binaries.

## Screenshots

![Codex Plus main screen with project, worktree, repository, and branch controls](docs/images/codex-plus-main-screen.png)

![Codex Plus Review tab showing nested git subrepositories](docs/images/codex-plus-git-subrepos.png)

<details>
<summary>More screenshots</summary>

![Codex Plus conversation view with adaptive project color accents](docs/images/codex-plus-conversation.png)

![Codex Plus sidebar with adaptive project colors](docs/images/codex-plus-project-colors.png)

</details>

## Purpose

Codex Plus and ChatGPT Plus are experimental local demonstrators for changes that can be layered onto an installed OpenAI desktop app without redistributing the app itself. The patcher is meant for technically curious users who want to inspect, test, or iterate on small binary patch sets against their own local copy.

The current built-in Codex Plus features are delivered by versioned ASAR
patches plus readable runtime plugins:

- rename the copied app and add patch provenance to the About dialog
- expose nested repositories in the Review pane
- add diagnostic detail for selected app-shell errors
- add user-message bubble color controls in Appearance settings
- add adaptive project colors for sidebar projects, grouped threads, pinned threads, user-message accents, and the composer
- show the active project path in the thread header with a copy action
- add the `Toggle sidebar blur` command palette entry to blur sidebar chat and project names for the current session
- add an `Open Developer Tools` panels command for opening the current Codex window's DevTools
- add the `Focus project selector` command and `CmdOrCtrl+.` shortcut for new-chat project selection
- add a fullscreen Mermaid diagram viewer with zoom controls

The generated app includes a readable Codex Plus runtime under
`webview/assets/codex-plus/`. Versioned ASAR patches install the runtime,
built-in plugins, and the small Codex core hooks those plugins use. See
[Runtime Plugin Support](docs/plugin-support.md) for the currently supported
plugin interfaces and [Plugin Architecture](docs/plugin-architecture.md) for
the layer rules. Use [Plugin Debugging](docs/plugin-debugging.md) for the
side-by-side dev launch and live proof workflow.

## How It Works

The patcher reads the installed `ChatGPT.app` when present, otherwise `Codex.app`, verifies the exact app version, bundle version, source family, and original `Contents/Resources/app.asar` SHA-256, then selects the matching patch queue. Unsupported app versions fail closed so a patch written for one bundle is not applied to a different bundle by accident.

When applying patches, the tool copies the source app to a family-specific target (`ChatGPT Plus.app` for ChatGPT sources, `Codex Plus.app` for Codex sources), rewrites selected packed ASAR files with ordered text transforms, adds Codex Plus runtime/plugin assets, updates bundle metadata such as the app name and identifier, refreshes Electron ASAR integrity metadata, and signs the copied app ad hoc. The source app is not modified.

The patch transforms should stay small where possible: their job is increasingly
to add reusable plugin interfaces and hook those interfaces into Codex core
surfaces, while feature behavior lives in readable runtime/plugin files.

## Disclaimer

**Disclaimer of Warranty and Limitation of Liability**

THIS SOFTWARE IS PROVIDED "AS IS," WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED. This is a modified, binary-patched demonstrator provided strictly for experimental or demonstration purposes.

The upstream developers, contributors, and maintainers assume NO responsibility or liability for any errors, malfunctions, data loss, or damages—including consequential or incidental damages—arising from the installation or use of this patched version. You use, test, or distribute this patched app at your sole and absolute risk.

The original authors and upstream suppliers are under no obligation to provide support, updates, fixes, or assistance with any issues, mess, or conflicts caused by this modified build.

## Usage

### Windows

To build the standalone Windows launcher from a development checkout, run
`npm run build:windows-exe`. The executable is written to
`work/codex-plus-patcher.exe`. On launch it discovers plugins in
`%USERPROFILE%\.codex\patches`, updates the `Codex Plus-win32` directory
beside the executable, and starts Codex with `%USERPROFILE%\.codex` and
`%APPDATA%\Codex` as its profiles. Run with `--dry-run` to inspect the
selected version and paths. If the target copy is already running, the
executable shows a terminal menu:

- **Запустить ещё один** starts the current build without applying changes;
  it uses the same profile and may activate the existing window.
- **Закрыть активный** closes that copy and its tray processes, applies the
  update, then starts it again. Closing may interrupt an active operation.
- Choose **0** to exit without changing the running app.

The patched copy and the Microsoft Store Codex app share these profiles, so do
not run both at the same time. If the default launcher file is already open,
build a second executable with
`npm run build:windows-exe -- --output work/codex-plus-patcher-next.exe`.
Press F12 or Ctrl+Shift+I in the patched app to toggle DevTools.

The account switcher is an optional Windows plugin. Install its
`plugin.json` and renderer entry under
`%USERPROFILE%\.codex\patches\windows-accounts\` and enable
`"nativeAccountSwitcher": true` in its manifest. The entry registers the
profile submenu with `CodexPlus.accounts.registerProfileEntries`.

With the plugin installed, open the bottom-left profile menu and select your name to see the active
ChatGPT account, saved accounts, and **Add account**. Codex reconnects its
local app-server while keeping the application open. Saved sessions switch
without opening the browser. During sign-in, **Return to
previous account** restores the previous session. The same submenu can remove
saved accounts from this computer.

Account switching uses the file-based ChatGPT login in `CODEX_HOME/auth.json`.
The plugin automatically saves the current login as Windows-encrypted JSON in `CODEX_HOME/accounts/`
(`%USERPROFILE%\.codex\accounts` with the standalone launcher). The accounts
share local Codex chats, projects, settings, and plugins in the same profile.

The Windows x64 port supports Microsoft Store Codex app version
`26.1117.41037`, build `29803`. It includes the external renderer plugin
runtime and native provider support. A plugin can declare an OpenAI-compatible
Responses endpoint in `nativeProvider`; its models appear in Codex's regular
model picker and use the normal Codex thread, composer, and turn flow. This is
the right integration for routing a model such as `free-auto` through another
provider. Renderer plugins can still use the model and provider APIs for
plugin-owned features.

From the repository directory, run in PowerShell:

```powershell
node src/cli.js apply
node src/cli.js launch-dev
```

The default source is the installed Microsoft Store app. The default target is
`work/Codex Plus-win32`. The first apply creates that copy. Later applies
update its app files in place while preserving its `.codex-plus-profile`
directory. Quit the patched copy, including its tray icon, before applying
changes.

Put each trusted plugin in `plugins/<plugin-id>/` with a `plugin.json`.
`plugins/` is local and ignored by Git.
`apply` rebuilds from the stock source and bundles every discovered plugin.
Move a plugin folder out of `plugins/` and run `apply` to remove it. Use
`--plugins-dir` to select a different collection or `--load-plugin` to add
explicit manifests to the collection.

The single-file Windows patcher discovers plugins from
`%USERPROFILE%\.codex\patches` and launches Codex with `%USERPROFILE%\.codex`
as its profile. The Node CLI uses `plugins/` by default; pass `--plugins-dir`
to use the profile patch directory during development.

Use `launch-dev` to open the copy with its own Electron profile and
`CODEX_HOME`, stored in the target's `.codex-plus-profile` directory by
default. Set `--remote-debugging-port` during plugin development to inspect
`app://-/index.html`. The Windows app runs as a workspace-local copy.

### macOS

Install the CLI:

```bash
npm install -g codex-plus-patcher
```

Or run it without a global install:

```bash
npx codex-plus-patcher apply
```

Show help:

```bash
codex-plus-patcher
```

Apply built-in patches with defaults:

```bash
codex-plus-patcher apply
```

By default this reads `/Applications/ChatGPT.app` when present and creates `~/Applications/ChatGPT Plus.app`. If ChatGPT is not installed, it falls back to `/Applications/Codex.app` and creates `~/Applications/Codex Plus.app`.

Validate the installed Codex version without copying or signing:

```bash
codex-plus-patcher apply --dry-run
```

Bundle a local plugin into a supported desktop build:

```bash
codex-plus-patcher apply --load-plugin ./my-plugin/plugin.json --target "./work/Codex Plus.app"
```

See [Runtime Plugin Support](docs/plugin-support.md) for the manifest format and
the model and provider APIs.

Apply a local development patch queue:

```bash
codex-plus-patcher apply --mode dev --patch-dir ./src/patches --target "./work/ChatGPT Plus.app"
```

Apply patches from a GitHub release asset:

```bash
codex-plus-patcher apply \
  --mode release \
  --github-repo OWNER/REPO
```

Print the machine-readable result:

```bash
codex-plus-patcher apply --dry-run --json
```

Inspect menu-related patch markers in a generated app:

```bash
codex-plus-patcher menu-diagnostics \
  --asar "~/Applications/ChatGPT Plus.app/Contents/Resources/app.asar"
```

For local development of the CLI wrapper:

```bash
npm link
codex-plus-patcher --help
```

## Patch Format

Patch queues export `patchSets` from `index.js`. Each patch set declares:

- exact Codex version, bundle version, and original `app.asar` SHA-256
- an ordered `patches` array with stable patch IDs
- optional bundle metadata updates for the copied app
- ordered file transforms applied to packed ASAR files
- optional `assetFiles` entries added to the packed ASAR, used for runtime code,
  built-in plugins, and plugin interface assets

Unsupported app versions fail closed.

## Development

```bash
npm test
npm run check
npm pack --dry-run
```

Business logic that can be tested outside Codex lives under `src/plus/`. The current nested repository TOML parser is shared by tests and the injected worker patch source.

## Porting Patches To A New App Version

1. Install the new `ChatGPT.app` or transition-period `Codex.app`.
2. Record `CFBundleShortVersionString`, `CFBundleVersion`, and raw `Contents/Resources/app.asar` SHA-256.
3. Copy the closest existing patch set in `src/patches/`.
4. Update target chunk filenames and fail-closed anchor strings by inspecting the new ASAR.
5. Run `npm test`, `npm run check`, and a dry run.
6. Apply the patch to a copied app and verify `codesign --verify --deep --strict`.
7. Launch manually and validate the features enabled for that source family. For ChatGPT ports, keep optional UI plugins disabled until current UI evidence and audit screenshots prove they still apply.

## Update Hook Direction

The update hook should be implemented as a separate patch in the queue. V1 should detect source app update completion, check GitHub Releases for a matching patch bundle, and offer to repatch `ChatGPT Plus.app` or `Codex Plus.app`. Silent auto-apply should be avoided until patch availability and signing failures are handled reliably.
