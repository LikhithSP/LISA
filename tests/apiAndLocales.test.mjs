import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

/**
 * Loads CommonJS Vercel handler `api/send-notification.js` with a mocked `web-push` module
 * so we can test all HTTP status paths even when `package.json` uses `"type": "module"`.
 */
function loadNotificationHandler(mockWebPush = {}) {
  const code = fs.readFileSync(path.resolve("api/send-notification.js"), "utf8");
  const mod = { exports: {} };
  const fakeRequire = (id) => {
    if (id === "web-push") {
      return {
        setVapidDetails: mockWebPush.setVapidDetails || (() => {}),
        sendNotification: mockWebPush.sendNotification || (async () => {}),
      };
    }
    throw new Error(`Unexpected require: ${id}`);
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: fakeRequire,
    process,
    console,
  });
  return mod.exports;
}

const createMockRes = () => {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
  return res;
};

test("/api/send-notification rejects non-POST methods with 405", async () => {
  const handler = loadNotificationHandler();
  const res = createMockRes();
  await handler({ method: "GET" }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.body.error, "Method Not Allowed");
});

test("/api/send-notification validates missing subscription (400), missing VAPID keys (500), success (200), and expired sub (410)", async () => {
  const handler = loadNotificationHandler();
  const resMissingSub = createMockRes();
  await handler({ method: "POST", body: {} }, resMissingSub);
  assert.equal(resMissingSub.statusCode, 400);
  assert.equal(resMissingSub.body.error, "Missing push subscription");

  const prevPub = process.env.VAPID_PUBLIC_KEY;
  const prevPriv = process.env.VAPID_PRIVATE_KEY;

  try {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    const resNoVapid = createMockRes();
    await handler(
      { method: "POST", body: { subscription: { endpoint: "https://example.com" } } },
      resNoVapid
    );
    assert.equal(resNoVapid.statusCode, 500);
    assert.match(resNoVapid.body.error, /VAPID keys not configured/);

    process.env.VAPID_PUBLIC_KEY = "pub";
    process.env.VAPID_PRIVATE_KEY = "priv";

    const resOk = createMockRes();
    await handler(
      { method: "POST", body: { subscription: { endpoint: "https://example.com" }, title: "Hi" } },
      resOk
    );
    assert.equal(resOk.statusCode, 200);
    assert.equal(resOk.body.success, true);

    const expiredHandler = loadNotificationHandler({
      sendNotification: async () => {
        const err = new Error("Gone");
        err.statusCode = 410;
        throw err;
      },
    });
    const resExpired = createMockRes();
    await expiredHandler(
      { method: "POST", body: { subscription: { endpoint: "https://example.com" } } },
      resExpired
    );
    assert.equal(resExpired.statusCode, 410);
    assert.equal(resExpired.body.expired, true);
  } finally {
    if (prevPub !== undefined) process.env.VAPID_PUBLIC_KEY = prevPub;
    else delete process.env.VAPID_PUBLIC_KEY;
    if (prevPriv !== undefined) process.env.VAPID_PRIVATE_KEY = prevPriv;
    else delete process.env.VAPID_PRIVATE_KEY;
  }
});

test("all 5 locale JSON files parse cleanly and share the same translation keys as en.json", () => {
  const localesDir = path.resolve("src/locales");
  const en = JSON.parse(fs.readFileSync(path.join(localesDir, "en.json"), "utf8"));
  const enKeys = Object.keys(en).sort();
  assert.ok(enKeys.length > 0);

  for (const file of ["hi.json", "kn.json", "ta.json", "te.json"]) {
    const data = JSON.parse(fs.readFileSync(path.join(localesDir, file), "utf8"));
    const keys = Object.keys(data).sort();
    const missing = enKeys.filter((k) => !(k in data));
    assert.deepEqual(missing, [], `Missing keys in ${file}: ${missing.join(", ")}`);
    assert.ok(keys.length >= enKeys.length);
  }
});
