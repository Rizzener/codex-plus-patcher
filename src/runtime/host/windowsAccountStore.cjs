const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

function readFile(filename) {
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error("Expected a regular account file");
  return fs.readFileSync(filename);
}

function writeAtomic(filename, contents) {
  const temporary = path.join(path.dirname(filename), `.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, contents, { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, filename);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function validId(id) {
  return typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
}

function readAccount(contents) {
  const { auth_mode: mode, tokens } = JSON.parse(contents);
  if ((mode != null && mode !== "chatgpt") || !tokens?.access_token || !tokens?.refresh_token) return null;
  const claims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString());
  const user = claims.sub || claims.email;
  if (typeof user !== "string" || !user) throw new Error("Missing ChatGPT user identity");
  const workspace = tokens.account_id || "";
  const id = createHash("sha256").update(JSON.stringify([user, workspace])).digest("hex");
  const label = (value) => typeof value === "string" ? value.trim().slice(0, 160) : "";
  const plan = label(claims["https://api.openai.com/auth"]?.chatgpt_plan_type);
  return {
    account: { id, name: label(claims.name), email: label(claims.email), ...(plan ? { plan } : {}) },
    userId: claims["https://api.openai.com/auth"]?.chatgpt_user_id,
    workspace,
  };
}

function createAccountStore(home, encryption) {
  const authPath = path.join(home, "auth.json");
  const directory = path.join(home, "accounts");
  const pendingPath = path.join(directory, "adding.json");

  function ensureDirectory() {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (!fs.lstatSync(directory).isDirectory()) throw new Error("Account directory has been redirected");
  }

  function snapshotPath(id) {
    if (!validId(id)) throw new Error("Invalid saved account ID");
    return path.join(directory, `${id}.json`);
  }

  function current() {
    const contents = readFile(authPath);
    return contents && { contents, account: readAccount(contents)?.account };
  }

  function saved(id) {
    const envelope = readFile(snapshotPath(id));
    if (!envelope) return null;
    const { version, encrypted } = JSON.parse(envelope);
    if (version !== 1 || typeof encrypted !== "string") throw new Error("Invalid saved account");
    const contents = encryption.decryptString(Buffer.from(encrypted, "base64"));
    const identity = readAccount(contents);
    if (identity?.account.id !== id) throw new Error("Saved account identity does not match");
    return { ...identity, contents };
  }

  function archive(entry) {
    const encrypted = encryption.encryptString(entry.contents.toString()).toString("base64");
    writeAtomic(snapshotPath(entry.account.id), JSON.stringify({ version: 1, encrypted }));
  }

  function pending() {
    const marker = readFile(pendingPath);
    const id = marker && JSON.parse(marker).previous;
    return validId(id) ? id : null;
  }

  function list() {
    const active = current();
    if (!active?.account && active) return { accounts: [], canAdd: false, restore: null };
    ensureDirectory();
    const previous = pending();
    if (active && (previous || !fs.existsSync(snapshotPath(active.account.id)))) {
      archive(active);
      if (previous) fs.unlinkSync(pendingPath);
    }
    const accounts = active ? [{ ...active.account, active: true }] : [];
    for (const filename of fs.readdirSync(directory)) {
      const id = filename.slice(0, -5);
      if (!filename.endsWith(".json") || !validId(id) || id === active?.account.id) continue;
      try {
        const entry = saved(id);
        if (entry) accounts.push({ ...entry.account, active: false });
      } catch {
        // A damaged or undecryptable snapshot must not hide the remaining accounts.
      }
    }
    return { accounts, canAdd: Boolean(active), restore: !active && accounts.some((entry) => entry.id === previous) ? previous : null };
  }

  function transition(action, id, expected) {
    ensureDirectory();
    const active = current();
    if ((active && !active.account) || (active?.account.id ?? null) !== expected) {
      throw new Error("The active account changed before the switch");
    }
    if (action === "add" && active) {
      archive(active);
      writeAtomic(pendingPath, JSON.stringify({ previous: expected }));
      fs.unlinkSync(authPath);
      return {
        identity: null,
        rollback() {
          if (current()) throw new Error("Sign-in changed during the switch");
          writeAtomic(authPath, active.contents);
          fs.rmSync(pendingPath, { force: true });
        },
      };
    }
    if (action !== "switch" || id === expected) throw new Error("Invalid account transition");
    const target = saved(id);
    if (!target) throw new Error("Saved account is unavailable");
    if (active) archive(active);
    writeAtomic(authPath, target.contents);
    return {
      identity: { id, email: target.account.email, userId: target.userId, workspace: target.workspace },
      rollback() {
        if (current()?.account?.id !== id) throw new Error("Sign-in changed during the switch");
        if (active) writeAtomic(authPath, active.contents);
        else fs.unlinkSync(authPath);
      },
    };
  }

  function usageIdentity(id) {
    ensureDirectory();
    const entry = saved(id);
    if (!entry) return null;
    const { tokens } = JSON.parse(entry.contents);
    return { accessToken: tokens.access_token, workspace: entry.workspace, userId: entry.userId };
  }

  function remove(id) {
    ensureDirectory();
    const active = current();
    if (id === active?.account?.id || id === pending()) throw new Error("The account is in use");
    fs.unlinkSync(snapshotPath(id));
  }

  return { activeId: () => current()?.account?.id ?? null, list, transition, remove, usageIdentity };
}

module.exports = { createAccountStore, validId };
