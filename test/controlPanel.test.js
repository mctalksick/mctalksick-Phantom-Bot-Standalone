const assert = require("node:assert/strict");
const test = require("node:test");
const {
  getGroupModerators,
  getGroupSettings,
  isGroupJid,
  normalizeUserJid,
  setGroupModerators,
  setGroupSetting,
} = require("../lib/controlPanel");

function createDatabase() {
  const groups = new Map();
  return {
    getGroup(jid) {
      return groups.get(jid) || {};
    },
    setGroup(jid, values) {
      groups.set(jid, { ...this.getGroup(jid), ...values });
    },
  };
}

test("validates and normalizes group and user JIDs", () => {
  assert.equal(isGroupJid("123-456@g.us"), true);
  assert.equal(isGroupJid("123@s.whatsapp.net"), false);
  assert.equal(
    normalizeUserJid("123456789:4@S.WHATSAPP.NET"),
    "123456789@s.whatsapp.net"
  );
  assert.equal(normalizeUserJid("12345@LID"), "12345@lid");
  assert.equal(normalizeUserJid("invalid"), null);
});

test("updates only supported group settings and normalizes moderators", () => {
  const db = createDatabase();
  const groupJid = "123-456@g.us";

  setGroupSetting(db, groupJid, "antilink", true);
  assert.equal(getGroupSettings(db, groupJid).antilink, true);
  assert.throws(() => setGroupSetting(db, groupJid, "unknown", true), TypeError);
  assert.throws(() => setGroupSetting(db, groupJid, "welcome", "yes"), TypeError);

  setGroupModerators(db, groupJid, ["123456789:2@s.whatsapp.net", "123456789@s.whatsapp.net", "12345@lid"]);
  assert.deepEqual(getGroupModerators(db, groupJid), [
    "123456789@s.whatsapp.net",
    "12345@lid",
  ]);
  assert.throws(
    () => setGroupModerators(db, groupJid, Array(21).fill("123456789@s.whatsapp.net")),
    TypeError
  );
});
