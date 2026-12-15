const assert = require("node:assert/strict");
const test = require("node:test");
const {
  canManageGroup,
  getSenderJid,
  isWhatsAppGroupAdmin,
} = require("../lib/groupAccess");

test("extracts sender JIDs from command context and group messages", () => {
  assert.equal(
    getSenderJid({ key: { remoteJid: "123-456@g.us", participant: "123456789:3@s.whatsapp.net" } }),
    "123456789@s.whatsapp.net"
  );
  assert.equal(
    getSenderJid({}, { senderJid: "12345@LID" }),
    "12345@lid"
  );
});

test("authorizes WhatsApp admins and configured moderators", async () => {
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: "123456789:1@s.whatsapp.net", admin: "admin" },
          { id: "987654321@s.whatsapp.net", admin: null },
        ],
      };
    },
  };
  const db = {
    getGroup() {
      return { controlModerators: ["987654321@s.whatsapp.net"] };
    },
  };

  assert.equal(await isWhatsAppGroupAdmin(sock, "123-456@g.us", "123456789@s.whatsapp.net"), true);
  assert.equal(await canManageGroup(sock, db, "123-456@g.us", "987654321@s.whatsapp.net"), true);
  assert.equal(await canManageGroup(sock, db, "123-456@g.us", "111111111@s.whatsapp.net"), false);
});
