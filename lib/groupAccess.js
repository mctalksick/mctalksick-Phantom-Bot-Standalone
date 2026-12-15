const {
  getGroupModerators,
  normalizeUserJid,
} = require("./controlPanel");

function getSenderJid(msg, ctx = {}) {
  return normalizeUserJid(
    ctx.senderJid ||
      ctx.sender ||
      msg?.key?.participant ||
      (msg?.key?.remoteJid?.endsWith("@g.us") ? "" : msg?.key?.remoteJid)
  );
}

async function isWhatsAppGroupAdmin(sock, groupJid, senderJid) {
  const metadata = await sock.groupMetadata(groupJid);
  const sender = normalizeUserJid(senderJid);
  return Boolean(
    metadata?.participants?.some(
      (participant) =>
        normalizeUserJid(participant.id) === sender &&
        (participant.admin === "admin" || participant.admin === "superadmin")
    )
  );
}

async function canManageGroup(sock, db, groupJid, senderJid) {
  const sender = normalizeUserJid(senderJid);
  if (getGroupModerators(db, groupJid).includes(sender)) return true;
  return isWhatsAppGroupAdmin(sock, groupJid, sender);
}

module.exports = { canManageGroup, getSenderJid, isWhatsAppGroupAdmin };
