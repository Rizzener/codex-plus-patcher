const pluginId = "omniroute-free-auto";
const endpoint = "https://omniroute.knoxnet.space/v1/chat/completions";
let dispose;

function providerError(code) {
  return Object.assign(new Error(code), { code });
}

async function* readSse(body) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let data = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? "\n\n" : value;
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        if (line || !data.length) continue;
        const payload = data.join("\n");
        data = [];
        if (payload === "[DONE]") return;
        const event = JSON.parse(payload);
        if (event.error) throw new Error("OmniRoute stream error");
        const content = event.choices?.[0]?.delta?.content;
        if (typeof content === "string" && content) yield content;
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

module.exports = {
  start(api) {
    dispose = api.providers.register({
      id: pluginId,
      async *stream({ model, messages, signal }) {
        const key = (await api.pluginConfig.get(pluginId, "OMNIROUTE_API_KEY"))?.trim();
        if (!key) throw providerError("PLUGIN_CONFIG_MISSING");
        const response = await fetch(endpoint, {
          method: "POST",
          signal,
          redirect: "error",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify({ model, messages, stream: true }),
        });
        if (response.status === 401 || response.status === 403) throw providerError("PLUGIN_AUTH_REJECTED");
        if (!response.ok || !response.body) throw new Error(`OmniRoute returned HTTP ${response.status}`);
        if (!response.headers.get("content-type")?.includes("text/event-stream")) {
          const result = await response.json();
          const content = result.choices?.[0]?.message?.content;
          if (typeof content !== "string" || !content) throw new Error("OmniRoute returned no message");
          yield content;
          return;
        }
        yield* readSse(response.body);
      },
    });
    api.models.register({ id: "free-auto", title: "Free Auto", providerId: pluginId });
  },
  stop() {
    dispose?.();
  },
};
