const { extendConnectSources } = require("../../core/runtime-plugins");
const { replaceOnce } = require("../lib/replace");

const title = "<title>ChatGPT</title>";
const runtime = '<script src="./assets/codex-plus/runtime.js"></script>';

function patchNativeModelPicker(source) {
  const anchor = "let eH=(0,f.uR)(er,et),e$=(0,f.MD)(ew,eH);";
  return replaceOnce(source, anchor,
    "[er,el]=window.CodexPlusHost.adapters.pluginModels.prepare(er,el,et);" + anchor,
    "Windows native model list");
}

function patchNativeProviderRequests(source) {
  const startAnchor = "config:I,threadSource:E,defaultFeatureOverrides:T,dynamicToolFeatureOverrides:A,personality:S,requestedHistoryMode:n";
  const startReplacement = "config:window.CodexPlusHost.adapters.pluginModels.configForModel(i?.settings.model,I),threadSource:E,defaultFeatureOverrides:T,dynamicToolFeatureOverrides:A,personality:S,requestedHistoryMode:n";
  const withThreadProvider = replaceOnce(source, startAnchor, startReplacement, "Windows native thread provider");
  return replaceOnce(withThreadProvider, "let c=()=>{let n=H.request;return(",
    "let c=()=>{let n=window.CodexPlusHost.adapters.pluginModels.requestForModel(H.request);return(",
    "Windows native turn provider");
}

module.exports = {
  id: "codex-win32-x64-26.1117.41037-29803",
  codexVersion: "26.1117.41037",
  bundleVersion: "29803",
  asarSha256: "8a437aad94098770c1bf5fd5385c204e162b62c6d7917f688741d74e05babe90",
  executableSha256: "21c2eac7703b43611392234738f669a8af23907585b231ebde54ca3cb104cc82",
  fileTransforms: [
    ["webview/assets/async/300239.0dc1893389.js", patchNativeModelPicker],
    ["webview/assets/async/911644.eaf037cac0.js", patchNativeProviderRequests],
    ["webview/assets/async/76344.84ea1532bf.js", (source) => {
      const withService = replaceOnce(source, 'var e_=n("i5AJ")', 'var CPXNT=n("SGsN"),e_=n("i5AJ")', "Windows notification module");
      return replaceOnce(withService, "nw=(0,i.gh)(Q.PR),nb=", "nw=(0,i.gh)(Q.PR),CPXBind=(window.CodexPlusHost.adapters.notifications.bind(nw.get(CPXNT.Id)),0),nb=", "Windows native notification service");
    }],
    [".vite/build/early-bootstrap.js", (source) => {
      if (!source.startsWith("(()=>{")) throw new Error("Missing Windows main startup anchor");
      return 'require("./codex-plus-devtools.cjs");\n' + source;
    }],
    [".vite/build/early-bootstrap-916-2fd4cc5178eaa3b5.js", (source) => {
      const anchor = "devTools:this.options.allowDevtools";
      if (source.split(anchor).length !== 3) throw new Error("Unexpected Windows DevTools preference anchors");
      return source.replaceAll(anchor, "devTools:!0");
    }],
    [".vite/build/preload.js", (source) =>
      source + '\nrequire("electron").contextBridge.exposeInMainWorld("__codexPlusOpenDevTools",()=>require("electron").ipcRenderer.invoke("codex-plus:devtools"));\n'],
  ],
  pluginConfigTransforms: [
    [".vite/build/early-bootstrap.js", (source) => {
      const anchor = 'require("./codex-plus-devtools.cjs");\n';
      return replaceOnce(source, anchor, anchor + 'require("./codex-plus-plugin-config.cjs");\n', "Windows plugin configuration startup");
    }],
    [".vite/build/preload.js", (source) =>
      source + '\nrequire("electron").contextBridge.exposeInMainWorld("__codexPlusPluginConfig",(id,key)=>require("electron").ipcRenderer.invoke("codex-plus:plugin-config",id,key));\n' +
        'require("electron").contextBridge.exposeInMainWorld("__codexPlusPluginConfigStatus",(id)=>require("electron").ipcRenderer.invoke("codex-plus:plugin-config-status",id));\n'],
  ],
  patchHtml(html, origins) {
    const patched = replaceOnce(html, title, title + runtime, "Windows runtime entry point");
    return extendConnectSources(patched, origins);
  },
};
