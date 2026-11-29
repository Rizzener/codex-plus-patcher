(function () {
  const globalObject = window;
  const api = globalObject.CodexPlus;
  const runtimeConfig = globalObject.__CodexPlusRuntimeConfig || {};
  const providers = new Map((runtimeConfig.nativeProviders || []).map((provider) => [provider.id, provider]));
  const models = new Map((runtimeConfig.nativeModels || []).map((model) => [model.id, model]));
  const checkedProviders = new Set();
  const modelCatalogs = new WeakMap();
  const selections = new Map();
  const selectionListeners = new Set();
  const isPluginModel = (model) => models.has(model);

  function subscribeSelection(listener) {
    selectionListeners.add(listener);
    return () => selectionListeners.delete(listener);
  }

  function selectionKey(hostId, conversationId) {
    return JSON.stringify([hostId || "local", conversationId ?? null]);
  }

  function selectLocal(hostId, conversationId, model, reasoningEffort) {
    const native = models.get(model);
    const key = selectionKey(hostId, conversationId);
    if (!native) {
      if (selections.delete(key)) for (const listener of selectionListeners) listener();
      return false;
    }
    selections.set(key, { model, reasoningEffort });
    notifyProviderStatus(native.providerId);
    for (const listener of selectionListeners) listener();
    return true;
  }

  function useSelection(react, settings, select, hostId, conversationId) {
    const key = selectionKey(hostId, conversationId);
    const snapshot = () => selections.get(key);
    const selected = react.useSyncExternalStore(subscribeSelection, snapshot, snapshot);
    return react.useMemo(() => [
      selected ? { ...settings, ...selected } : settings,
      (model, reasoningEffort, options) => {
        if (selectLocal(hostId, conversationId, model, reasoningEffort)) return Promise.resolve(true);
        return select(model, reasoningEffort, options);
      },
    ], [key, selected, select, settings]);
  }

  function useModelSettings(react, settings, hostId, conversationId) {
    const key = selectionKey(hostId, conversationId);
    const snapshot = () => selections.get(key);
    const selected = react.useSyncExternalStore(subscribeSelection, snapshot, snapshot);
    return react.useMemo(() => selected ? { ...settings, ...selected } : settings, [settings, selected]);
  }

  function modelInfo(template, model) {
    const reasoning = Array.isArray(template?.supportedReasoningEfforts) && template.supportedReasoningEfforts.length
      ? template.supportedReasoningEfforts.map((entry) => ({ ...entry }))
      : [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }];
    return {
      ...(template || {}),
      model: model.id,
      displayName: model.title,
      supportedReasoningEfforts: reasoning,
      defaultReasoningEffort: template?.defaultReasoningEffort || reasoning[0].reasoningEffort,
    };
  }

  function notifyProviderStatus(providerId) {
    if (checkedProviders.has(providerId)) return;
    checkedProviders.add(providerId);
    Promise.resolve(globalObject.__codexPlusPluginConfigStatus?.(providerId)).then((status) => {
      if (!status || status.ready) return;
      const language = document.documentElement.lang.split("-")[0];
      const messages = language === "ru"
        ? {
            missingKey: "Добавьте ключ провайдера в .env плагина и перезапустите Codex.",
            providerConfig: "Не удалось настроить Free Auto в профиле Codex.",
          }
        : {
            missingKey: "Add the provider key to the plugin .env file, then restart Codex.",
            providerConfig: "Free Auto could not be configured in the Codex profile.",
          };
      api.notifications.show(
        status.reason === "provider-config" ? messages.providerConfig : messages.missingKey,
        { type: "danger", id: "codex-plus-native-provider-" + providerId },
      );
    }).catch(() => checkedProviders.delete(providerId));
  }

  function prepare(currentModels, currentOptions, selectedModel) {
    const modelList = Array.isArray(currentModels) ? [...currentModels] : [];
    const optionList = Array.isArray(currentOptions) ? [...currentOptions] : [];
    for (const model of models.values()) {
      if (!providers.has(model.providerId)) continue;
      const existingModel = modelList.find((entry) => entry?.model === model.id);
      const existingOption = optionList.find((entry) => entry?.model?.model === model.id);
      if (existingModel && existingOption) continue;
      const template = optionList.find((entry) => entry?.model?.model === selectedModel)?.model
        || modelList.find((entry) => entry?.model === selectedModel)
        || optionList.find((entry) => entry?.model)?.model
        || modelList[0];
      if (!template) continue;
      const info = existingModel || existingOption?.model || modelInfo(template, model);
      if (!existingModel) {
        const index = modelList.findIndex((entry) => typeof entry?.model === "string");
        modelList.splice(index < 0 ? modelList.length : index + 1, 0, info);
      }
      if (!existingOption) {
        const index = optionList.findIndex((entry) => typeof entry?.model?.model === "string");
        optionList.splice(index < 0 ? optionList.length : index + 1, 0, { model: info });
      }
    }
    const selected = models.get(selectedModel);
    if (selected) notifyProviderStatus(selected.providerId);
    return [modelList, optionList];
  }

  function catalog(currentModels, selectedModel) {
    if (!models.size || !currentModels?.length) return currentModels;
    return prepare(currentModels, undefined, selectedModel)[0];
  }

  function catalogData(data) {
    if (!models.size || !data?.models?.length) return data;
    if (!modelCatalogs.has(data)) {
      modelCatalogs.set(data, { ...data, models: catalog(data.models) });
    }
    return modelCatalogs.get(data);
  }

  function configForModel(modelId, config) {
    const model = models.get(modelId);
    if (!model || !providers.has(model.providerId)) return config;
    return { ...(config || {}), model_provider: model.providerId };
  }

  function collaborationForSelection(mode, selection) {
    return {
      mode: "default",
      ...mode,
      settings: {
        developer_instructions: null,
        ...mode?.settings,
        model: selection.model,
        reasoning_effort: selection.reasoningEffort,
      },
    };
  }

  function openingRequest(request, hostId) {
    if (hostId !== "local" || request.mode === "durable" || request.sideConversation || request.cloudThreadPrototype) return request;
    const selected = selections.get(selectionKey(hostId, null));
    if (!selected) return request;
    return { ...request, collaborationMode: collaborationForSelection(request.collaborationMode, selected) };
  }

  function rememberOpenedThread(request, hostId, threadId) {
    const settings = request.collaborationMode?.settings;
    if (hostId === "local" && threadId != null && settings && models.has(settings.model)) {
      selectLocal(hostId, threadId, settings.model, settings.reasoning_effort);
    }
  }

  function requestForModel(request, hostId, threadId) {
    if (!request || typeof request !== "object") return request;
    const localSelection = hostId === "local" && threadId != null && selections.get(selectionKey(hostId, threadId));
    if (localSelection) {
      request = { ...request, model: localSelection.model, effort: localSelection.reasoningEffort,
        collaborationMode: collaborationForSelection(request.collaborationMode, localSelection) };
    }
    const modelId = request.model ?? request.collaborationMode?.settings?.model;
    const selected = models.get(modelId);
    if (selected && providers.has(selected.providerId)) {
      return {
        ...request,
        model: modelId,
        modelProvider: selected.providerId,
        config: configForModel(modelId, request.config),
      };
    }
    const nativeProviderActive = [request.modelProvider, request.config?.model_provider]
      .some((providerId) => providers.has(providerId));
    if (!nativeProviderActive) return request;
    return {
      ...request,
      modelProvider: "openai",
      config: { ...(request.config || {}), model_provider: "openai" },
    };
  }

  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (event.repeat || (key !== "f12" && !(key === "i" && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void globalObject.__codexPlusOpenDevTools?.();
  }, true);

  globalObject.CodexPlusHost.adapters.pluginModels = { catalog, catalogData, configForModel, isPluginModel, openingRequest,
    prepare, rememberOpenedThread, requestForModel, selectLocal, useModelSettings, useSelection };
})();
