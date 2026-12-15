const {
  isGroupJid,
  normalizeUserJid,
} = require("../lib/controlPanel");
const { getSenderJid, isWhatsAppGroupAdmin } = require("../lib/groupAccess");

function formatPendingRequests(requests) {
  if (!Array.isArray(requests)) {
    throw new TypeError("WhatsApp returned an invalid pending-request list.");
  }
  if (requests.length === 0) {
    return { text: "There are no pending join requests.", mentions: [] };
  }

  const mentions = [];
  const lines = requests.map((participant, index) => {
    const normalizedJid = normalizeUserJid(
      participant?.phone_number || participant?.pn || participant?.jid
    );
    const jid = normalizedJid?.endsWith("@s.whatsapp.net")
      ? normalizedJid
      : null;
    const name = String(participant?.notify || participant?.name || "")
      .replace(/[\r\n]/g, " ")
      .trim()
      .slice(0, 80);

    if (!jid) {
      return `${index + 1}. ${name || "Pending user (ID only)"}`;
    }

    mentions.push(jid);
    return `${index + 1}. @${name || jid.split("@")[0]}`;
  });

  return {
    text: `*Pending join requests* (${requests.length})\n${lines.join("\n")}`,
    mentions,
  };
}

module.exports = {
  name: "pending",
  aliases: ["pendingrequests", "joinrequests", "listpending"],
  description: "List pending group join requests",
  category: "admin",
  usage: "pending",
  formatPendingRequests,
  handler: async (sock, msg, _args = [], ctx = {}) => {
    const groupJid = msg?.key?.remoteJid;
    if (!isGroupJid(groupJid)) {
      return sock.sendMessage(groupJid, {
        text: "This command is only available in groups.",
      });
    }

    try {
      const sender = getSenderJid(msg, ctx);
      if (!sender || !(await isWhatsAppGroupAdmin(sock, groupJid, sender))) {
        return sock.sendMessage(groupJid, {
          text: "Only WhatsApp group admins can view pending join requests.",
        });
      }

      const requests = await sock.groupRequestParticipantsList(groupJid);
      const result = formatPendingRequests(requests);
      return sock.sendMessage(groupJid, result, { quoted: msg });
    } catch (error) {
      console.error("[Pending] Failed to list join requests:", error);
      return sock.sendMessage(groupJid, {
        text: "Could not load pending join requests. Check the bot's group permissions and logs.",
      });
    }
  },
};
