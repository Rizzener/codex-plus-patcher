(function () {
  const api = window.CodexPlus;
  const composerSelector = '[data-codex-composer-root][data-composer-placement="home"]';
  const editorSelector = '[data-codex-composer][contenteditable="true"]';
  const triggerSelector = 'button[data-composer-navigation-target="reasoning"]';
  const sendSelector = "button.size-token-button-composer.bg-composer-primary:not([data-composer-voice-start])";
  const optionMarker = "data-codex-plus-plugin-model-option";
  const listeners = new Set();
  let revision = 0;
  let session = null;

  const strings = {
    en: {
      models: "Plugin models", stop: "Stop", waiting: "Waiting for response…",
      stopped: "Response stopped", failed: "The provider could not complete the request.", user: "You",
      attachments: "Remove attachments to send text to this model.", draft: "The draft could not be cleared. Try sending again.",
      configMissing: "Add the provider key to the plugin’s .env file and send again.",
      authRejected: "The provider rejected the key. Update the plugin’s .env file and retry.",
    },
    ru: {
      models: "Модели плагинов", stop: "Остановить",
      waiting: "Ожидание ответа…", stopped: "Ответ остановлен", failed: "Провайдер не смог завершить запрос.", user: "Вы",
      attachments: "Уберите вложения, чтобы отправить текст этой модели.", draft: "Не удалось очистить черновик. Повторите отправку.",
      configMissing: "Добавьте ключ провайдера в .env плагина и отправьте сообщение снова.",
      authRejected: "Провайдер отклонил ключ. Обновите .env плагина и повторите запрос.",
    },
  };
  const copy = () => strings[document.documentElement.lang.split("-")[0]] || strings.en;

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function notify() {
    revision++;
    for (const listener of listeners) listener();
  }

  function homeComposer() {
    return Array.from(document.querySelectorAll(composerSelector)).find((root) =>
      root.getClientRects().length && root.querySelector(editorSelector) && root.querySelector(triggerSelector));
  }

  function removeTriggerLabel(previous) {
    if (!previous.trigger) return;
    previous.label?.remove();
    previous.trigger.removeAttribute("data-codex-plus-plugin-model-trigger");
    if (previous.ariaLabel == null) previous.trigger.removeAttribute("aria-label");
    else previous.trigger.setAttribute("aria-label", previous.ariaLabel);
  }

  function syncTrigger() {
    if (!session) return;
    const trigger = session.root.querySelector(triggerSelector);
    if (trigger === session.trigger && session.label?.parentElement === trigger) return;
    removeTriggerLabel(session);
    if (!trigger) return;
    const label = document.createElement("span");
    label.setAttribute("data-codex-plus-plugin-model-label", "");
    label.textContent = session.model.title;
    session.trigger = trigger;
    session.label = label;
    session.ariaLabel = trigger.getAttribute("aria-label");
    trigger.setAttribute("data-codex-plus-plugin-model-trigger", "");
    trigger.setAttribute("aria-label", session.model.title);
    trigger.append(label);
  }

  function reset() {
    if (!session) return;
    const previous = session;
    session = null;
    previous.controller?.abort();
    previous.panel.remove();
    removeTriggerLabel(previous);
    notify();
  }

  function select(model) {
    const root = homeComposer();
    if (!root || session?.model.id === model.id) return;
    reset();
    const panel = document.createElement("section");
    panel.setAttribute("data-codex-plus-model-transcript", "");
    panel.setAttribute("aria-label", model.title);
    panel.hidden = true;
    root.before(panel);
    const notice = document.createElement("div");
    notice.setAttribute("role", "status");
    panel.append(notice);
    session = { model, root, panel, notice, messages: [], controller: null };
    syncTrigger();
    notify();
  }

  function Options({ jsx, Item, Label, useStore }) {
    useStore(subscribe, () => revision);
    const models = api.models.list();
    if (!models.length || !homeComposer()) return null;
    const text = copy();
    const rows = models.map((model) => jsx(Item, {
      [optionMarker]: model.id,
      role: "menuitemradio",
      "aria-checked": session?.model.id === model.id,
      onSelect: () => select(model),
      children: model.title,
    }, model.id));
    return jsx("div", {
      role: "group",
      "aria-label": text.models,
      "data-codex-plus-plugin-model-group": "",
      children: [jsx(Label, { children: text.models }, "label"), ...rows],
    });
  }

  function clearEditor(editor) {
    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("delete");
  }

  function message(panel, label, text) {
    const row = document.createElement("article");
    const title = document.createElement("strong");
    title.textContent = label;
    const body = document.createElement("div");
    body.textContent = text;
    row.append(title, body);
    panel.append(row);
    return body;
  }

  async function submit(active) {
    if (active.controller) return;
    const editor = active.root.querySelector(editorSelector);
    const labels = copy();
    active.notice.textContent = "";
    if (active.root.querySelector("[data-composer-attachment-pill], [data-composer-attachments-row] > *") ||
        editor?.querySelector('[contenteditable="false"], img')) {
      active.panel.hidden = false;
      active.notice.textContent = labels.attachments;
      active.root.scrollIntoView({ block: "nearest" });
      return;
    }
    const text = editor?.innerText.trim();
    if (!text) return;
    clearEditor(editor);
    if (editor.textContent.trim()) {
      active.panel.hidden = false;
      active.notice.textContent = labels.draft;
      active.root.scrollIntoView({ block: "nearest" });
      return;
    }
    const user = { role: "user", content: text };
    const controller = new AbortController();
    active.controller = controller;
    active.panel.hidden = false;
    message(active.panel, labels.user, text);
    const reply = message(active.panel, active.model.title, labels.waiting);
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    const stop = document.createElement("button");
    stop.type = "button";
    stop.textContent = labels.stop;
    stop.addEventListener("click", () => controller.abort(), { once: true });
    active.panel.append(status, stop);
    active.root.scrollIntoView({ block: "nearest" });
    let body = "";
    try {
      const messages = [...active.messages, user].map((entry) => ({ ...entry }));
      for await (const chunk of api.models.stream(active.model.id, { messages, signal: controller.signal })) {
        body += chunk;
        reply.textContent = body;
        active.panel.scrollTop = active.panel.scrollHeight;
      }
      reply.textContent = body;
      active.messages.push(user, { role: "assistant", content: body });
    } catch (error) {
      reply.textContent = body;
      if (controller.signal.aborted) status.textContent = labels.stopped;
      else if (error?.code === "PLUGIN_CONFIG_MISSING" || error?.code === "PLUGIN_AUTH_REJECTED") {
        const text = error.code === "PLUGIN_CONFIG_MISSING" ? labels.configMissing : labels.authRejected;
        try {
          api.notifications.show(text, { type: "danger" });
          status.remove();
          reply.parentElement.remove();
          const last = active.panel.querySelector("article:last-of-type");
          last?.remove();
          if (!active.messages.length) active.panel.hidden = true;
          if (!editor.textContent.trim()) {
            editor.focus();
            document.execCommand("insertText", false, user.content);
          }
        } catch {
          status.textContent = text;
        }
      }
      else status.textContent = labels.failed;
    } finally {
      stop.remove();
      active.controller = null;
    }
  }

  function handleSubmit(event) {
    const active = session;
    if (!active?.root.contains(event.target) || !event.target.closest) return;
    if (event.type === "keydown") {
      if (event.key !== "Enter" || event.shiftKey || event.altKey ||
          event.isComposing || !event.target.closest(editorSelector)) return;
    } else if (!event.target.closest(sendSelector)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void submit(active);
  }

  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (event.repeat || (key !== "f12" && !(key === "i" && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void window.__codexPlusOpenDevTools?.();
  }, true);
  document.addEventListener("keydown", handleSubmit, true);
  document.addEventListener("click", (event) => {
    if (event.target.closest?.(`[data-model-picker-view] [role="menuitemradio"]:not([${optionMarker}])`)) reset();
    else handleSubmit(event);
  }, true);

  api.models.subscribe(() => {
    if (session && !api.models.list().some((model) => model.id === session.model.id)) reset();
    else notify();
  });
  new MutationObserver(() => {
    if (!session) return;
    if (!session.root.isConnected || session.root.getAttribute("data-composer-placement") !== "home") reset();
    else syncTrigger();
  }).observe(document.documentElement, { childList: true, subtree: true });

  const styles = document.createElement("style");
  styles.textContent = `
    [data-model-picker-view="simple"] [data-codex-plus-plugin-model-group] { display: none; }
    [data-codex-plus-plugin-model-trigger] > :not([data-codex-plus-plugin-model-label]) { display: none !important; }
    [data-codex-plus-plugin-model-label] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    [data-codex-plus-model-transcript]:not([hidden]) {
      display: grid; align-content: start; gap: 12px; height: min(30vh, 300px); overflow: auto;
      margin-block-end: 14px; padding: 12px 16px; border: 1px solid var(--color-border);
      border-radius: 12px; color: var(--color-text);
    }
    [data-codex-plus-model-transcript] article div { white-space: pre-wrap; overflow-wrap: anywhere; }
    [data-codex-plus-model-transcript] button { justify-self: start; cursor: pointer; text-decoration: underline; }
    [data-codex-plus-model-transcript] [role="status"]:empty { display: none; }
  `;
  document.head.append(styles);
  window.CodexPlusHost.adapters.pluginModels = { Options };
})();
