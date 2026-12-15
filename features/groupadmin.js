const db = require("../lib/database");
const {
  getGroupModerators,
  isGroupJid,
  normalizeUserJid,
  recordAudit,
  setGroupModerators,
} = require("../lib/controlPanel");
const { getSenderJid, isWhatsAppGroupAdmin } = require("../lib/groupAccess");

module.exports = {
  name: "groupadmin",
  aliases: ["groupmod"],
  description: "Manage moderators for Phantom group settings",
  category: "admin",
  usage: "groupadmin add|remove|list [number]",
  handler: async (sock, msg, args = [], ctx = {}) => {
    const jid = msg?.key?.remoteJid;
    if (!isGroupJid(jid)) {
      return sock.sendMessage(jid, { text: "This command is only available in groups." });
    }

    try {
      const actor = getSenderJid(msg, ctx);
      if (!actor || !(await isWhatsAppGroupAdmin(sock, jid, actor))) {
        return sock.sendMessage(jid, { text: "Only WhatsApp group admins can manage Phantom moderators." });
      }

      const action = String(args[0] || "list").toLowerCase();
      const moderators = getGroupModerators(db, jid);
      if (action === "list") {
        return sock.sendMessage(jid, {
          text: moderators.length
            ? `*Phantom moderators*\n${moderators.map((moderator) => `• ${moderator}`).join("\n")}`
            : "No Phantom moderators are configured for this group.",
        });
      }
      if (!["add", "remove"].includes(action)) {
        return sock.sendMessage(jid, {
          text: `Use: ${ctx.PREFIX || "."}groupadmin add|remove|list [number]`,
        });
      }

      const target = normalizeUserJid(args[1]);
      if (!target) {
        return sock.sendMessage(jid, { text: "Provide a WhatsApp number or user JID." });
      }

      const updated =
        action === "add"
          ? [...new Set([...moderators, target])]
          : moderators.filter((moderator) => moderator !== target);
      if (updated.length === moderators.length && action === "add") {
        return sock.sendMessage(jid, { text: "That person is already a Phantom moderator." });
      }
      if (updated.length === moderators.length && action === "remove") {
        return sock.sendMessage(jid, { text: "That person is not a Phantom moderator." });
      }

      setGroupModerators(db, jid, updated);
      recordAudit("group-moderator", {
        group: jid,
        actor,
        details: { action, target, source: "command" },
      });
      return sock.sendMessage(jid, {
        text: `${target} ${action === "add" ? "added as" : "removed from"} a Phantom moderator.`,
      });
    } catch (error) {
      console.error("[GroupAdmin] Failed to update moderators:", error);
      return sock.sendMessage(jid, {
        text: "Could not update group moderators. Check the bot logs for details.",
      });
    }
  },
};
