const http = require("http");
const { timingSafeEqual } = require("crypto");
const {
  GROUP_SETTINGS,
  createBackup,
  getGroupModerators,
  getGroupSettings,
  isGroupJid,
  listGroups,
  normalizeUserJid,
  readAudit,
  recordAudit,
  setGroupModerators,
  setGroupSetting,
} = require("./controlPanel");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 8192;

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Phantom Control Panel</title>
  <style>
    :root { color-scheme: dark; font: 16px system-ui, sans-serif; background: #10131b; color: #eef2ff; }
    body { max-width: 900px; margin: 2rem auto; padding: 0 1rem; }
    section { background: #1a2030; border: 1px solid #303a50; border-radius: 12px; padding: 1rem; margin: 1rem 0; }
    h1, h2 { margin-top: 0; } input, select, button { font: inherit; margin: .25rem; padding: .55rem; border-radius: 6px; }
    input, select { background: #0e1320; color: inherit; border: 1px solid #52617a; }
    button { border: 0; cursor: pointer; background: #7c5cff; color: white; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
    .muted { color: #aab4ca; }
  </style>
</head>
<body>
  <h1>Phantom Control Panel</h1>
  <p class="muted">Group controls are opt-in. Use a strong dashboard token and keep it private.</p>
  <section>
    <h2>Secure access</h2>
    <div class="row"><input id="token" type="password" autocomplete="off" placeholder="Dashboard token">
    <button id="save-token">Use token for this tab</button><button id="refresh">Refresh</button></div>
    <p id="status" class="muted">Not connected.</p>
  </section>
  <section>
    <h2>Group settings</h2>
    <div class="row">
      <input id="group" placeholder="Group JID (…@g.us)">
      <select id="setting"></select>
      <select id="enabled"><option value="true">Enabled</option><option value="false">Disabled</option></select>
      <button id="save-setting">Save setting</button>
    </div>
    <div class="row">
      <input id="moderator" placeholder="Moderator number or JID">
      <button id="add-moderator">Add moderator</button><button id="remove-moderator">Remove moderator</button>
    </div>
    <pre id="groups"></pre>
  </section>
  <section>
    <h2>Audit and backups</h2>
    <div class="row"><button id="load-audit">Load audit log</button><button id="download-backup">Download backup</button></div>
    <pre id="audit"></pre>
  </section>
  <script>
    const settingNames = ${JSON.stringify(GROUP_SETTINGS)};
    const tokenField = document.getElementById("token");
    const statusBox = document.getElementById("status");
    const groupsBox = document.getElementById("groups");
    const auditBox = document.getElementById("audit");
    tokenField.value = sessionStorage.getItem("phantom-dashboard-token") || "";
    for (const [key, label] of Object.entries(settingNames)) {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = label;
      document.getElementById("setting").append(option);
    }
    function currentToken() {
      return tokenField.value || sessionStorage.getItem("phantom-dashboard-token") || "";
    }
    async function api(path, options = {}) {
      const headers = { Authorization: "Bearer " + currentToken(), ...(options.headers || {}) };
      if (options.body) headers["Content-Type"] = "application/json";
      const response = await fetch(path, { ...options, headers });
      if (!response.ok) throw new Error(await response.text() || response.statusText);
      return response;
    }
    async function refresh() {
      try {
        const statusResponse = await api("/api/status");
        const status = await statusResponse.json();
        statusBox.textContent = "Online · " + status.version + " · uptime " + status.uptime;
        const groupResponse = await api("/api/groups");
        groupsBox.textContent = JSON.stringify(await groupResponse.json(), null, 2);
      } catch (error) {
        statusBox.textContent = error.message;
      }
    }
    document.getElementById("save-token").onclick = () => {
      sessionStorage.setItem("phantom-dashboard-token", tokenField.value);
      refresh();
    };
    document.getElementById("refresh").onclick = refresh;
    document.getElementById("save-setting").onclick = async () => {
      try {
        await api("/api/groups/" + encodeURIComponent(document.getElementById("group").value) + "/settings", {
          method: "POST",
          body: JSON.stringify({ setting: document.getElementById("setting").value,
            enabled: document.getElementById("enabled").value === "true" })
        });
        await refresh();
      } catch (error) { statusBox.textContent = error.message; }
    };
    async function changeModerator(action) {
      try {
        await api("/api/groups/" + encodeURIComponent(document.getElementById("group").value) + "/moderators", {
          method: "POST",
          body: JSON.stringify({ action, jid: document.getElementById("moderator").value })
        });
        await refresh();
      } catch (error) { statusBox.textContent = error.message; }
    }
    document.getElementById("add-moderator").onclick = () => changeModerator("add");
    document.getElementById("remove-moderator").onclick = () => changeModerator("remove");
    document.getElementById("load-audit").onclick = async () => {
      try {
        const response = await api("/api/audit");
        auditBox.textContent = JSON.stringify(await response.json(), null, 2);
      } catch (error) { auditBox.textContent = error.message; }
    };
    document.getElementById("download-backup").onclick = async () => {
      try {
        const response = await api("/api/backup");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = "phantom-backup.json";
        link.click();
        URL.revokeObjectURL(link.href);
      } catch (error) { statusBox.textContent = error.message; }
    };
  </script>
</body>
</html>`;

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(res, statusCode, value) {
  const body = JSON.stringify(value);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function bearerMatches(req, token) {
  const expected = Buffer.from(token);
  const header = req.headers.authorization || "";
  const match = /^Bearer (.+)$/i.exec(header);
  if (!match) return false;
  const supplied = Buffer.from(match[1]);
  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

async function readJsonBody(req) {
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new HttpError(413, "Request body is too large.");
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk.toString("utf8");
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      throw new HttpError(413, "Request body is too large.");
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

function parseGroupRoute(pathname, suffix) {
  const prefix = "/api/groups/";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return null;
  const encoded = pathname.slice(prefix.length, -suffix.length);
  let jid;
  try {
    jid = decodeURIComponent(encoded);
  } catch {
    throw new HttpError(400, "Invalid group JID encoding.");
  }
  if (!isGroupJid(jid)) throw new HttpError(400, "Invalid group JID.");
  return jid;
}

function createControlDashboard({ config, logger = console, database }) {
  const db = database || require("./database");
  const token = config.DASHBOARD_TOKEN || "";
  const enabled = Buffer.byteLength(token) >= 32;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (
        req.method === "GET" &&
        (url.pathname === "/" || url.pathname === "/healthz")
      ) {
        return sendJson(res, 200, {
          status: "online",
          bot: config.BOT_NAME,
          version: config.BOT_VERSION,
          uptimeSeconds: Math.floor(process.uptime()),
        });
      }
      if (req.method === "GET" && url.pathname === "/dashboard") {
        if (!enabled) {
          return sendJson(res, 503, {
            error: "Set DASHBOARD_TOKEN to a random secret of at least 32 characters.",
          });
        }
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(DASHBOARD_HTML);
      }
      if (!url.pathname.startsWith("/api/")) {
        return sendJson(res, 404, { error: "Not found." });
      }
      if (!enabled) {
        return sendJson(res, 503, { error: "Dashboard authentication is not configured." });
      }
      if (!bearerMatches(req, token)) {
        return sendJson(res, 401, { error: "Unauthorized." });
      }

      if (req.method === "GET" && url.pathname === "/api/status") {
        return sendJson(res, 200, {
          bot: config.BOT_NAME,
          version: config.BOT_VERSION,
          node: process.version,
          uptime: Math.floor(process.uptime()),
          memory: process.memoryUsage(),
        });
      }
      if (req.method === "GET" && url.pathname === "/api/groups") {
        return sendJson(res, 200, listGroups(db));
      }
      if (req.method === "GET" && url.pathname === "/api/audit") {
        return sendJson(res, 200, readAudit(200));
      }
      if (req.method === "GET" && url.pathname === "/api/backup") {
        const backup = createBackup();
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${backup.fileName}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(backup.buffer);
      }

      const settingsGroup = parseGroupRoute(url.pathname, "/settings");
      if (req.method === "POST" && settingsGroup) {
        const body = await readJsonBody(req);
        const setting = String(body.setting || "");
        if (!Object.hasOwn(GROUP_SETTINGS, setting) || typeof body.enabled !== "boolean") {
          throw new HttpError(400, "Choose a supported setting and a boolean value.");
        }
        const before = Boolean((db.getGroup(settingsGroup) || {})[setting]);
        setGroupSetting(db, settingsGroup, setting, body.enabled);
        recordAudit("group-setting", {
          group: settingsGroup,
          details: { setting, from: before, to: body.enabled, source: "dashboard" },
        });
        return sendJson(res, 200, {
          group: settingsGroup,
          settings: getGroupSettings(db, settingsGroup),
        });
      }

      const moderatorsGroup = parseGroupRoute(url.pathname, "/moderators");
      if (req.method === "POST" && moderatorsGroup) {
        const body = await readJsonBody(req);
        const target = normalizeUserJid(body.jid);
        if (!target || !["add", "remove"].includes(body.action)) {
          throw new HttpError(400, "Provide a valid moderator JID and add/remove action.");
        }
        const current = getGroupModerators(db, moderatorsGroup);
        const updated =
          body.action === "add"
            ? [...new Set([...current, target])]
            : current.filter((jid) => jid !== target);
        setGroupModerators(db, moderatorsGroup, updated);
        recordAudit("group-moderator", {
          group: moderatorsGroup,
          details: { action: body.action, target, source: "dashboard" },
        });
        return sendJson(res, 200, { group: moderatorsGroup, moderators: updated });
      }

      return sendJson(res, 404, { error: "Not found." });
    } catch (error) {
      const status = error instanceof HttpError ? error.statusCode : 500;
      if (status === 500) logger.error("[Dashboard] Request failed:", error);
      return sendJson(res, status, { error: status === 500 ? "Request failed." : error.message });
    }
  });

  if (enabled) {
    const backupTimer = setInterval(() => {
      try {
        createBackup();
        logger.info("[Dashboard] Scheduled backup created.");
      } catch (error) {
        logger.error("[Dashboard] Scheduled backup failed:", error);
      }
    }, DAY_MS);
    backupTimer.unref();
    server.on("close", () => clearInterval(backupTimer));
  }

  return server;
}

module.exports = { createControlDashboard };
