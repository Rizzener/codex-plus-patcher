const { extendConnectSources } = require("../../core/runtime-plugins");
const { replaceOnce } = require("../lib/replace");

const title = "<title>ChatGPT</title>";
const runtime = '<script src="./assets/codex-plus/runtime.js"></script>';

const composerPicker = nativeModelPicker("let eG=(0,f.uR)(et,el),eJ=(0,f.MD)(ey,eG);", "et", "eo", "el");

function patchComposerPicker(source) {
  const catalog = replaceOnce(composerPicker(source), "let n9=eQ,te=n9?.find",
    "let n9=window.CodexPlusHost.adapters.pluginModels.catalog(eQ,nR),te=n9?.find",
    "Windows composer model catalog");
  const settings = replaceOnce(catalog, "let nJ=(0,ek.O)(M),nH=",
    "nz=window.CodexPlusHost.adapters.pluginModels.useModelSettings(p,nz,nA,l6);let nJ=(0,ek.O)(M),nH=",
    "Windows composer subscribes to plugin model selection");
  const selected = replaceOnce(settings, "nH=nJ?.selectedModelId??nz.model",
    "nH=window.CodexPlusHost.adapters.pluginModels.isPluginModel(nz.model)?nz.model:nJ?.selectedModelId??nz.model",
    "Windows composer selected model");
  return replaceOnce(selected, "return nJ?.isAeon?nJ.selectModelAndReasoningEffort(op(e),l,t):n$(op(e),l,t,n)",
    "if(window.CodexPlusHost.adapters.pluginModels.selectLocal(nA,l6,e,l))return t(),Promise.resolve(!0);return nJ?.isAeon&&!window.CodexPlusHost.adapters.pluginModels.isPluginModel(nz.model)?nJ.selectModelAndReasoningEffort(op(e),l,t):n$(op(e),l,t,n)",
    "Windows composer selects a plugin model locally");
}

function nativeModelPicker(anchor, models, options, selectedModel) {
  const args = models + "," + options;
  return (source) => replaceOnce(source, anchor,
    `[${args}]=window.CodexPlusHost.adapters.pluginModels.prepare(${args},${selectedModel});` + anchor,
    "Windows native model list");
}

function modelSettingsCatalog(data, loading, query, selectionAnchor, settings, setter) {
  const anchor = `let{data:${data},isLoading:${loading}}=${query}`;
  return (source) => replaceOnce(replaceOnce(source, anchor,
    `let{data:CPXCatalog,isLoading:${loading}}=${query},${data}=window.CodexPlusHost.adapters.pluginModels.catalogData(CPXCatalog)`,
    "Windows model settings catalog"), selectionAnchor,
    `let [CPXSettings,${setter}]=window.CodexPlusHost.adapters.pluginModels.useSelection(i,${settings},${selectionAnchor.split("=")[1].slice(0, -1)},ec,e);${settings}=CPXSettings;`,
    "Windows local plugin model selection");
}

function patchNativeProviderRequests(source) {
  const startAnchor = "config:I,threadSource:E,defaultFeatureOverrides:T,dynamicToolFeatureOverrides:A,personality:S,requestedHistoryMode:n";
  const startReplacement = "config:window.CodexPlusHost.adapters.pluginModels.configForModel(i?.settings.model,I),threadSource:E,defaultFeatureOverrides:T,dynamicToolFeatureOverrides:A,personality:S,requestedHistoryMode:n";
  const withThreadProvider = replaceOnce(source, startAnchor, startReplacement, "Windows native thread provider");
  const turn = replaceOnce(withThreadProvider, "let c=()=>{let n=H.request;return(",
    "let c=()=>{let n=window.CodexPlusHost.adapters.pluginModels.requestForModel(H.request,e.getHostId(),t);return(",
    "Windows native turn provider");
  const opening = replaceOnce(turn, "g){t.assertActive();let _=null!=i&&",
    "g){t.assertActive();n=window.CodexPlusHost.adapters.pluginModels.openingRequest(n,e.getHostId());let _=null!=i&&",
    "Windows opening message model selection");
  return replaceOnce(opening, "Q,F,T??d,J));null!=P&&e.updateConversationState(ee",
    "Q,F,T??d,J));window.CodexPlusHost.adapters.pluginModels.rememberOpenedThread(n,e.getHostId(),ee);null!=P&&e.updateConversationState(ee",
    "Windows created thread model selection");
}

function patchOpeningDispatch(source) {
  const opening = replaceOnce(source, "let V=r,F,N={mode:V.mode",
    "let V=window.CodexPlusHost.adapters.pluginModels.openingRequest(r,t),F,N={mode:V.mode",
    "Windows composer dispatch model");
  return replaceOnce(opening, "afterConversationCreated:null==M&&null==a?void 0:async r=>{null!=V.clientUserMessageId",
    "afterConversationCreated:null==M&&null==a&&!window.CodexPlusHost.adapters.pluginModels.isPluginModel(V.collaborationMode?.settings.model)?void 0:async r=>{window.CodexPlusHost.adapters.pluginModels.rememberOpenedThread(V,t,r);null!=V.clientUserMessageId",
    "Windows composer dispatch thread model");
}

function patchNewWindow(source) {
  const request = replaceOnce(source, 'Z(e=>{let t=null!=B.windowsActivation?Aq(e):null;',
    'Z(e=>{if(e.includes("--codex-plus-new-window"))return void te(void 0,void 0,!0);let t=null!=B.windowsActivation?Aq(e):null;',
    "Windows second instance window action");
  return replaceOnce(request, 'te=async(e,t)=>{try{let r=eM.getPrimaryWindow()??await eB("/");',
    'te=async(e,t,n)=>{try{let r=n?await eB("/"):(eM.getPrimaryWindow()??await eB("/"));',
    "Windows second instance native window factory");
}

module.exports = {
  id: "codex-win32-x64-26.1117.41037-29803",
  codexVersion: "26.1117.41037",
  bundleVersion: "29803",
  asarSha256: "8a437aad94098770c1bf5fd5385c204e162b62c6d7917f688741d74e05babe90",
  executableSha256: "21c2eac7703b43611392234738f669a8af23907585b231ebde54ca3cb104cc82",
  fileTransforms: [
    ["webview/assets/async/300239.0dc1893389.js",
      nativeModelPicker("let eH=(0,f.uR)(er,et),e$=(0,f.MD)(ew,eH);", "er", "el", "et")],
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
    ["webview/assets/async/79584.107a308b22.js", patchComposerPicker],
    ["webview/assets/async/899333.11d349e59b.js",
      nativeModelPicker("let eB=(0,f.uR)(es,et),eQ=(0,f.MD)(eb,eB);", "es", "ea", "et")],
    ["webview/assets/async/415411.d65345f8ff.js", modelSettingsCatalog("ey", "eP", "(0,x.Ym)(m)", "let e$=Q;", "ez", "e$")],
    ["webview/assets/async/688692.f45a6492e8.js", modelSettingsCatalog("eI", "eC", "(0,V.Ym)(h)", "let eJ=q;", "eF", "eJ")],
    ["webview/assets/async/992177.b0247e49de.js", patchOpeningDispatch],
  ],
  newWindowTransform: [".vite/build/early-bootstrap-916-2fd4cc5178eaa3b5.js", patchNewWindow],
  pluginConfigTransforms: [
    [".vite/build/early-bootstrap.js", (source) => {
      const anchor = 'require("./codex-plus-devtools.cjs");\n';
      return replaceOnce(source, anchor, anchor + 'require("./codex-plus-plugin-config.cjs");\n', "Windows plugin configuration startup");
    }],
    [".vite/build/preload.js", (source) =>
      source + '\nrequire("electron").contextBridge.exposeInMainWorld("__codexPlusPluginConfig",(id,key)=>require("electron").ipcRenderer.invoke("codex-plus:plugin-config",id,key));\n' +
        'require("electron").contextBridge.exposeInMainWorld("__codexPlusPluginConfigStatus",(id)=>require("electron").ipcRenderer.invoke("codex-plus:plugin-config-status",id));\n'],
  ],
  settingsPageTransforms: [
    ["webview/assets/async/468418.d29c9693b2.js", (source) => {
      const wired = replaceOnce(source, "function eq(e){var t,a,i,o,d",
        "let CPXNav=d;function eq(e){var t,a,i,o,d", "Windows Account settings router");
      return replaceOnce(wired, '},e.slug)}),null]},e.key)',
        '},e.slug)}),window.CodexPlusHost.adapters.settingsPages.links(s.jsx,CPXNav.zy,CPXNav.Zp,el.jl,e.key,tg)]},e.key)',
        "Windows Account settings navigation");
    }],
    ["webview/assets/async/191628.7c4ce6e8ec.js", (source) => replaceOnce(source,
      "let o=tz.Fu[s];",
      "let o=window.CodexPlusHost.adapters.settingsPages.page(r.jsx,u,s,l.hash,tz.Fu[s]);",
      "Windows Account settings page")],
  ],
  usageRailTransforms: [
    ["webview/assets/async/212106.25764f7d75.js", (source) => replaceOnce(source,
      "U=B[59],U}function X(e){",
      "U=B[59],window.CodexPlusHost.adapters.settingsPages.usageRail(a,s,u.Ab,H,U)}function X(e){",
      "Windows ambient usage rail extension")],
  ],
  accountDispatchTransforms: [
    ["webview/assets/async/992177.b0247e49de.js", (source) => replaceOnce(source,
      "async function E(e,t,r,{afterConversationCreated:a,",
      "async function E(...a){return window.CodexPlusHost.adapters.accounts.opening(CPXOpen,a)}async function CPXOpen(e,t,r,{afterConversationCreated:a,",
      "Windows local account routing before chat creation")],
    ["webview/assets/async/911644.eaf037cac0.js", (source) => replaceOnce(source,
      "async function of(e,t){let n=e.observeRequest();try{",
      "async function of(e,t){let n=e.observeRequest();try{await window.CodexPlusHost.adapters.accounts.beforeTurn(e,t,n);",
      "Windows local account routing before a turn")],
  ],
  accountTransforms: [
    [".vite/build/early-bootstrap.js", (source) => {
      const anchor = 'require("./codex-plus-devtools.cjs");\n';
      return replaceOnce(source, anchor, anchor + 'require("./codex-plus-accounts.cjs");\n', "Windows accounts main process");
    }],
    [".vite/build/early-bootstrap-916-2fd4cc5178eaa3b5.js", (source) => replaceOnce(source,
      'this.connections=e,this.applicationNetwork=t}async restart(e){await this.connections.getConnection(e).restart({intent:"restart"})}',
      'this.connections=e,this.applicationNetwork=t,globalThis.__codexPlusBindAccountConnection(()=>e.getConnection(ox.n))}async restart(e){await this.connections.getConnection(e).restart({intent:"restart"})}',
      "Windows account switch binds the local app-server connection")],
    [".vite/build/preload.js", (source) =>
      source + '\nrequire("electron").contextBridge.exposeInMainWorld("__codexPlusAccounts",(a,i)=>require("electron").ipcRenderer.invoke("codex-plus:accounts",a,i));\n'],
    ["webview/assets/async/811343.a0600a2e94.js", (source) => {
      const wired = replaceOnce(source, 'eV=a("TzfR");function ez(',
        'eV=a("TzfR");let CPXProfile=(t,p)=>window.CodexPlusHost.adapters.accounts.profile(n.jsx,x,D.ms,t,p);function ez(',
        "Windows account submenu components");
      return replaceOnce(wired, "h=(0,n.jsxs)(V,{disabled:z,onOpenChange:i,workspaceIdentity:d,children:[u,$,m,p]})",
        "h=CPXProfile(V,{disabled:z,onOpenChange:i,workspaceIdentity:d,children:[u,$,m,p]})",
        "Windows account submenu in the profile header");
    }],
  ],
  patchHtml(html, origins) {
    const patched = replaceOnce(html, title, title + runtime, "Windows runtime entry point");
    return extendConnectSources(patched, origins);
  },
};
