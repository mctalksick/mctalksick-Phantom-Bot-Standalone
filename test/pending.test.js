const assert = require("node:assert/strict");
const test = require("node:test");
const pending = require("../features/pending");

test("formats pending requests without exposing LIDs", () => {
  const result = pending.formatPendingRequests([
    { jid: "123456789@s.whatsapp.net", notify: "Alice\nAdmin" },
    { jid: "12345@lid", notify: "Bob" },
    {},
  ]);

  assert.equal(
    result.text,
    "*Pending join requests* (3)\n1. @Alice Admin\n2. Bob\n3. Pending user (ID only)"
  );
  assert.deepEqual(result.mentions, ["123456789@s.whatsapp.net"]);
});

test("allows only WhatsApp group admins to view pending requests", async () => {
  const groupJid = "123-456@g.us";
  const msg = {
    key: { remoteJid: groupJid, participant: "123456789@s.whatsapp.net" },
  };
  let fetched = false;
  const sock = {
    async groupMetadata() {
      return {
        participants: [{ id: "123456789@s.whatsapp.net", admin: "admin" }],
      };
    },
    async groupRequestParticipantsList() {
      fetched = true;
      return [{ jid: "987654321@s.whatsapp.net" }];
    },
    async sendMessage(...args) {
      return args;
    },
  };

  const result = await pending.handler(sock, msg);
  assert.equal(fetched, true);
  assert.equal(result[1].text, "*Pending join requests* (1)\n1. @987654321");
  assert.deepEqual(result[1].mentions, ["987654321@s.whatsapp.net"]);

  const deniedSock = {
    async groupMetadata() {
      return {
        participants: [{ id: "123456789@s.whatsapp.net", admin: null }],
      };
    },
    async sendMessage(...args) {
      return args;
    },
  };
  const denied = await pending.handler(deniedSock, msg);
  assert.equal(deniedSock.groupRequestParticipantsList, undefined);
  assert.match(denied[1].text, /Only WhatsApp group admins/);
});
