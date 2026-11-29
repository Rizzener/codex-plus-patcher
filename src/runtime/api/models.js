(function () {
  const globalObject = typeof window !== "undefined" ? window : globalThis;
  const { CodexPlus, __CodexPlusRuntime: { safeId } } = globalObject;
  const providers = new Map();
  const models = new Map();
  const listeners = new Set();

  function notifyModelsChanged() {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        CodexPlus.diagnostics?.log("models.listenerError", { message: String(error) });
      }
    }
  }

  CodexPlus.providers = {
    register({ id, stream }) {
      const providerId = safeId(id);
      if (providers.has(providerId)) throw new Error(`Provider already registered: ${providerId}`);
      if (typeof stream !== "function") throw new TypeError("Provider must define stream()");
      const provider = { stream };
      providers.set(providerId, provider);
      return () => {
        if (providers.get(providerId) !== provider) return;
        providers.delete(providerId);
        let changed = false;
        for (const [modelId, model] of models) {
          if (model.providerId === providerId) changed = models.delete(modelId) || changed;
        }
        if (changed) notifyModelsChanged();
      };
    },
    list() {
      return Array.from(providers.keys());
    },
  };

  CodexPlus.models = {
    register({ id, title, providerId, providerModel = id }) {
      const modelId = safeId(id);
      const owner = safeId(providerId);
      if (models.has(modelId)) throw new Error(`Model already registered: ${modelId}`);
      if (!providers.has(owner)) throw new Error(`Provider is unavailable: ${owner}`);
      const model = {
        id: modelId,
        title: safeId(title),
        providerId: owner,
        providerModel: safeId(providerModel),
      };
      models.set(modelId, model);
      notifyModelsChanged();
      return () => {
        if (models.get(modelId) !== model) return;
        models.delete(modelId);
        notifyModelsChanged();
      };
    },
    list() {
      return Array.from(models.values(), (model) => ({ ...model }));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async *stream(modelId, { messages, signal }) {
      signal?.throwIfAborted();
      const model = models.get(modelId);
      if (!model) throw new Error(`Model is unavailable: ${modelId}`);
      const provider = providers.get(model.providerId);
      const chunks = await provider.stream({ model: model.providerModel, messages, signal });
      if (typeof chunks?.[Symbol.asyncIterator] !== "function") {
        throw new TypeError("Provider stream() must return an async iterable");
      }
      for await (const chunk of chunks) {
        signal?.throwIfAborted();
        if (typeof chunk !== "string") throw new TypeError("Provider stream chunks must be strings");
        yield chunk;
        signal?.throwIfAborted();
      }
      signal?.throwIfAborted();
    },
  };
})();
