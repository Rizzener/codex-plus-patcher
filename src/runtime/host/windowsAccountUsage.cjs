const usageUrl = "https://chatgpt.com/backend-api/wham/usage";

function summarizeUsage(windows, planType, canExecute) {
  return {
    ok: true,
    ...(typeof canExecute === "boolean" ? { canExecute } : {}),
    windows: windows.filter((bucket) => Number.isFinite(bucket?.usedPercent) &&
      Number.isFinite(bucket.windowDurationMins) && bucket.windowDurationMins > 0).map((bucket) => ({
      minutes: bucket.windowDurationMins,
      remaining: Math.min(100, Math.max(0, 100 - bucket.usedPercent)),
      resetsAt: Number.isFinite(bucket.resetsAt) ? bucket.resetsAt : null,
    })),
    plan: typeof planType === "string" ? planType.slice(0, 80) : null,
  };
}

async function readSavedAccountUsage(identity, fetchUsage) {
  if (!identity) return { ok: false, reason: "account-unavailable" };
  const { accessToken, workspace, userId } = identity;
  const headers = { Accept: "application/json", Authorization: "Bearer " + accessToken };
  if (workspace) headers["ChatGPT-Account-ID"] = workspace;
  const response = await fetchUsage(usageUrl, {
    headers, credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, reason: response.status === 401 ? "sign-in-required" :
      response.status === 403 ? "usage-restricted" : "usage-unavailable" };
  }
  const data = await response.json();
  if (!data || typeof data !== "object" || !("rate_limit" in data || "plan_type" in data) ||
      (workspace && data.account_id && data.account_id !== workspace) ||
      (userId && data.user_id && data.user_id !== userId)) {
    return { ok: false, reason: "usage-unavailable" };
  }
  const windows = [data.rate_limit?.primary_window, data.rate_limit?.secondary_window].map((bucket) => ({
    usedPercent: bucket?.used_percent,
    windowDurationMins: bucket?.limit_window_seconds / 60,
    resetsAt: bucket?.reset_at,
  }));
  const usage = data.rate_limit;
  const canExecute = usage?.allowed === false || usage?.limit_reached === true || data.spend_control?.reached === true
    ? false : usage?.allowed === true ? true : undefined;
  return summarizeUsage(windows, data.plan_type, canExecute);
}

module.exports = { readSavedAccountUsage, summarizeUsage };
