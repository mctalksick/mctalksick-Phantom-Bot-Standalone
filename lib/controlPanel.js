const fs = require("fs");
const path = require("path");

const GROUP_SETTINGS = Object.freeze({
  welcome: "Welcome messages",
  goodbye: "Goodbye messages",
  antibadword: "Bad-word filter",
  antilink: "Link protection",
  antispam: "Spam protection",
  antiflood: "Flood protection",
  antistatus: "Status protection",
});

const DATA_DIR = path.join(__dirname, "..", "data", "control-panel");
const AUDIT_PATH = path.join(DATA_DIR, "audit.jsonl");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const MAX_AUDIT_BYTES = 2 * 1024 * 1024;
const MAX_AUDIT_RECORDS = 2000;
const MAX_DATABASE_BYTES = 25 * 1024 * 1024;
const BACKUP_RETENTION = 7;

function isGroupJid(jid) {
  return typeof jid === "string" && /^[\d-]+@g\.us$/i.test(jid);
}

function normalizeUserJid(jid) {
  if (typeof jid !== "string") return null;
  const value = jid.trim().replace(/:\d+@/, "@").toLowerCase();
  if (/^\d{7,15}$/.test(value)) return `${value}@s.whatsapp.net`;
  if (/^\d+@lid$/i.test(value)) return value;
  if (/^\d{7,15}@(s\.whatsapp\.net|c\.us)$/i.test(value)) {
    return value.replace(/@c\.us$/i, "@s.whatsapp.net");
  }
  return null;
}

function getGroupSettings(db, jid) {
  if (!isGroupJid(jid)) throw new TypeError("Invalid group JID.");
  const group = db.getGroup(jid) || {};
  return Object.fromEntries(
    Object.keys(GROUP_SETTINGS).map((key) => [key, Boolean(group[key])])
  );
}

function getGroupModerators(db, jid) {
  if (!isGroupJid(jid)) throw new TypeError("Invalid group JID.");
  const group = db.getGroup(jid) || {};
  return Array.isArray(group.controlModerators)
    ? group.controlModerators.map(normalizeUserJid).filter(Boolean)
    : [];
}

function setGroupSetting(db, jid, setting, enabled) {
  if (!isGroupJid(jid)) throw new TypeError("Invalid group JID.");
  if (!Object.hasOwn(GROUP_SETTINGS, setting)) {
    throw new TypeError("Unsupported group setting.");
  }
  if (typeof enabled !== "boolean") {
    throw new TypeError("Setting value must be boolean.");
  }
  db.setGroup(jid, { [setting]: enabled });
}

function setGroupModerators(db, jid, moderators) {
  if (!isGroupJid(jid)) throw new TypeError("Invalid group JID.");
  if (!Array.isArray(moderators) || moderators.length > 20) {
    throw new TypeError("A group can have at most 20 moderators.");
  }
  const normalized = moderators.map(normalizeUserJid);
  if (normalized.some((jid) => !jid)) {
    throw new TypeError("Invalid moderator JID.");
  }
  db.setGroup(jid, { controlModerators: [...new Set(normalized)] });
}

function listGroups(db, databasePath = path.resolve("database.json")) {
  let groups = {};
  try {
    const data = JSON.parse(fs.readFileSync(databasePath, "utf8"));
    groups = data.groups && typeof data.groups === "object" ? data.groups : {};
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  return Object.keys(groups)
    .filter(isGroupJid)
    .map((jid) => ({
      jid,
      settings: getGroupSettings(db, jid),
      moderators: getGroupModerators(db, jid),
    }));
}

function readAudit(limit = 100) {
  let contents;
  try {
    contents = fs.readFileSync(AUDIT_PATH, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  return contents
    .split("\n")
    .filter(Boolean)
    .slice(-Math.max(1, Math.min(Number(limit) || 100, 500)))
    .map((line) => JSON.parse(line))
    .reverse();
}

function recordAudit(action, { group, actor, details = {} } = {}) {
  if (typeof action !== "string" || !/^[a-z0-9-]{1,48}$/i.test(action)) {
    throw new TypeError("Invalid audit action.");
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const entry = {
    at: new Date().toISOString(),
    action,
    group: isGroupJid(group) ? group : null,
    actor: normalizeUserJid(actor),
    details,
  };
  fs.appendFileSync(AUDIT_PATH, `${JSON.stringify(entry)}\n`, { mode: 0o600 });

  if (fs.statSync(AUDIT_PATH).size > MAX_AUDIT_BYTES) {
    const retained = fs
      .readFileSync(AUDIT_PATH, "utf8")
      .split("\n")
      .filter(Boolean)
      .slice(-MAX_AUDIT_RECORDS);
    fs.writeFileSync(AUDIT_PATH, `${retained.join("\n")}\n`, { mode: 0o600 });
  }
  return entry;
}

function createBackup(databasePath = path.resolve("database.json")) {
  const stats = fs.statSync(databasePath);
  if (stats.size > MAX_DATABASE_BYTES) {
    throw new Error("Database is too large for a control-panel backup.");
  }
  const database = JSON.parse(fs.readFileSync(databasePath, "utf8"));
  const createdAt = new Date().toISOString();
  const fileName = `phantom-backup-${createdAt.replace(/[:.]/g, "-")}.json`;
  const backup = {
    formatVersion: 1,
    createdAt,
    database,
    audit: readAudit(500),
  };
  const buffer = Buffer.from(JSON.stringify(backup, null, 2));
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const targetPath = path.join(BACKUP_DIR, fileName);
  const temporaryPath = `${targetPath}.tmp`;
  fs.writeFileSync(temporaryPath, buffer, { mode: 0o600 });
  fs.renameSync(temporaryPath, targetPath);

  const oldBackups = fs
    .readdirSync(BACKUP_DIR)
    .filter((name) => /^phantom-backup-.*\.json$/.test(name))
    .sort()
    .reverse()
    .slice(BACKUP_RETENTION);
  for (const name of oldBackups) {
    fs.unlinkSync(path.join(BACKUP_DIR, name));
  }

  return { fileName, buffer };
}

module.exports = {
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
};
