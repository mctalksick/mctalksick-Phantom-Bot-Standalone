const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createControlDashboard } = require("../lib/controlDashboard");

const token = "test-dashboard-token-0123456789abcdef";
const groupWrites = [];
const database = {
  getGroup() {
    return {};
  },
  setGroup(...args) {
    groupWrites.push(args);
  },
};
const server = createControlDashboard({
  config: { DASHBOARD_TOKEN: token, BOT_NAME: "Test Bot", BOT_VERSION: "1.0" },
  database,
  logger: { error() {}, info() {} },
});
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
});

test("keeps health checks public and protects dashboard APIs with the token", async () => {
  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "online");

  const unauthorized = await fetch(`${baseUrl}/api/status`);
  assert.equal(unauthorized.status, 401);
  const authorized = await fetch(`${baseUrl}/api/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(authorized.status, 200);
  assert.equal((await authorized.json()).bot, "Test Bot");

  const dashboard = await fetch(`${baseUrl}/dashboard`);
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /Phantom Control Panel/);
});

test("rejects unsupported settings without changing group data", async () => {
  const response = await fetch(
    `${baseUrl}/api/groups/${encodeURIComponent("123-456@g.us")}/settings`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ setting: "unknown", enabled: true }),
    }
  );
  assert.equal(response.status, 400);
  assert.deepEqual(groupWrites, []);
});

test("keeps the control dashboard disabled when no token is configured", async () => {
  const disabledServer = createControlDashboard({
    config: { BOT_NAME: "Test Bot", BOT_VERSION: "1.0" },
    database,
    logger: { error() {}, info() {} },
  });
  await new Promise((resolve) => disabledServer.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${disabledServer.address().port}/dashboard`
    );
    assert.equal(response.status, 503);
  } finally {
    await new Promise((resolve, reject) =>
      disabledServer.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
