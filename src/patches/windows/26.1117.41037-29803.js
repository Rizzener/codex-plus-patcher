const { extendConnectSources } = require("../../core/runtime-plugins");
const { replaceOnce } = require("../lib/replace");

const title = "<title>ChatGPT</title>";
const runtime = '<script src="./assets/codex-plus/runtime.js"></script>';
const modelOptions = "(0,l.jsx)(window.CodexPlusHost.adapters.pluginModels.Options,{jsx:l.jsx,Item:c.ms.Item,Label:c.ms.SectionLabel,useStore:o.useSyncExternalStore})";

function patchModelPicker(source) {
  const advanced = "children:[ev,ey.beforeModels,X,$,J,ee,th,et,S,en,ey.extras]";
  return replaceOnce(source, advanced, `${advanced.slice(0, -1)},${modelOptions}]`, "Windows model list");
}

module.exports = {
  id: "codex-win32-x64-26.1117.41037-29803",
  codexVersion: "26.1117.41037",
  bundleVersion: "29803",
  asarSha256: "8a437aad94098770c1bf5fd5385c204e162b62c6d7917f688741d74e05babe90",
  executableSha256: "21c2eac7703b43611392234738f669a8af23907585b231ebde54ca3cb104cc82",
  fileTransforms: [["webview/assets/async/377960.1fb21cd25d.js", patchModelPicker]],
  pluginConfigTransforms: [
    [".vite/build/early-bootstrap.js", (source) => {
      if (!source.startsWith("(()=>{")) throw new Error("Missing Windows main startup anchor");
      return 'require("./codex-plus-plugin-config.cjs");\n' + source;
    }],
    [".vite/build/preload.js", (source) =>
      source + '\nrequire("electron").contextBridge.exposeInMainWorld("__codexPlusPluginConfig",(id,key)=>require("electron").ipcRenderer.invoke("codex-plus:plugin-config",id,key));\n'],
  ],
  patchHtml(html, origins) {
    const patched = replaceOnce(html, title, title + runtime, "Windows runtime entry point");
    return extendConnectSources(patched, origins);
  },
};
