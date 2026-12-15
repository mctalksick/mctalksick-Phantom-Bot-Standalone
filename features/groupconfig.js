const db = require("../lib/database");
const {
  GROUP_SETTINGS,
  getGroupSettings,
  isGroupJid,
  recordAudit,
  setGroupSetting,
} = require("../lib/controlPanel");
const { canManageGroup, getSenderJid } = require("../lib/groupAccess");

module.exports = {
  name: "groupconfig",
  aliases: ["gc"],
  description: "View and update opt-in group automations",
  category: "admin",
  usage: "groupconfig [setting on|off]",
  handler: async (sock, msg, args = [], ctx = {}) => {
    const jid = msg?.key?.remoteJid;
    if (!isGroupJid(jid)) {
      return sock.sendMessage(jid, { text: "This command is only available in groups." });
    }

    try {
      const actor = getSenderJid(msg, ctx);
      if (!actor || !(await canManageGroup(sock, db, jid, actor))) {
        return sock.sendMessage(jid, { text: "Only group admins or configured moderators can change group settings." });
      }

      const setting = String(args[0] || "").toLowerCase();
      const value = String(args[1] || "").toLowerCase();
      if (!setting) {
        const settings = getGroupSettings(db, jid);
        const lines = Object.entries(GROUP_SETTINGS).map(
          ([key, label]) => `• ${key}: ${settings[key] ? "on" : "off"} — ${label}`
        );
        return sock.sendMessage(jid, {
          text: `*Group automations*\n${lines.join("\n")}\n\nUse: ${ctx.PREFIX || "."}groupconfig <setting> on|off`,
        });
      }

      if (!Object.hasOwn(GROUP_SETTINGS, setting) || !["on", "off"].includes(value)) {
        return sock.sendMessage(jid, {
          text: `Choose a setting and on/off:\n${Object.keys(GROUP_SETTINGS).join(", ")}`,
        });
      }

      const enabled = value === "on";
      const previous = getGroupSettings(db, jid)[setting];
      setGroupSetting(db, jid, setting, enabled);
      recordAudit("group-setting", {
        group: jid,
        actor,
        details: { setting, from: previous, to: enabled, source: "command" },
      });
      return sock.sendMessage(jid, {
        text: `${GROUP_SETTINGS[setting]} ${enabled ? "enabled" : "disabled"}.`,
      });
    } catch (error) {
      console.error("[GroupConfig] Failed to update group settings:", error);
      return sock.sendMessage(jid, {
        text: "Could not update group settings. Check the bot logs for details.",
      });
    }
  },
};
