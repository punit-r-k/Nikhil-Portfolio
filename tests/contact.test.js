import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import handler from "../api/contact.js";
import configHandler from "../api/contact-config.js";

const envKeys = ["RESEND_API_KEY", "RESEND_FROM_EMAIL", "CONTACT_TO_EMAIL", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "CONTACT_ALLOWED_HOSTNAMES", "VERCEL_ENV"];
let originalEnv;
beforeEach(() => {
  originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    RESEND_API_KEY: "test-api-key", RESEND_FROM_EMAIL: "Portfolio <contact@example.com>",
    CONTACT_TO_EMAIL: "owner@example.com", TURNSTILE_SITE_KEY: "public-test-site-key",
    TURNSTILE_SECRET_KEY: "private-test-secret", CONTACT_ALLOWED_HOSTNAMES: "www.example.com,preview.example.com",
    VERCEL_ENV: "production",
  });
});
afterEach(() => {
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

const valid = () => ({
  name: "Zoë O'Connor", email: "zoe+scores@example.com", project: "Performance or score",
  subject: "Score request", message: "Hello!\nI'd like the score for <Hiraeth>.\n谢谢！", website: "",
  "cf-turnstile-response": "fresh-token",
});
const verified = () => ({ success: true, hostname: "www.example.com", action: "contact" });
const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
function response() {
  return {
    headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; },
  };
}
async function submit(t, body = valid(), { verification = verified(), verifyStatus = 200, sendStatus = 200, verifyError, sendError, request = {} } = {}) {
  const calls = [];
  const logs = [];
  t.mock.method(console, "warn", (...args) => logs.push(args));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options, payload: JSON.parse(options.body) });
    if (url.includes("siteverify")) {
      if (verifyError) throw verifyError;
      return reply(verification, verifyStatus);
    }
    if (sendError) throw sendError;
    return reply({ id: "email-id" }, sendStatus);
  });
  const res = response();
  await handler({ method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body, ...request }, res);
  return { res, calls, logs, sends: calls.filter((call) => call.url.includes("resend.com")) };
}

test("verified messages preserve text and send only to the configured owner", async (t) => {
  const body = valid();
  body.to = "attacker@example.net";
  body.from = "attacker@example.net";
  body.cc = ["victim@example.net"];
  const { res, calls, sends } = await submit(t, body);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { ok: true });
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.deepEqual(calls[0].payload, { secret: "private-test-secret", response: "fresh-token" });
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].payload.to, ["owner@example.com"]);
  assert.equal(sends[0].payload.from, "Portfolio <contact@example.com>");
  assert.equal(sends[0].payload.reply_to, body.email);
  assert.equal(sends[0].payload.cc, undefined);
  assert.equal(sends[0].payload.bcc, undefined);
  assert.equal(sends[0].payload.html, undefined);
  assert.ok(sends[0].payload.text.endsWith(body.message));
  assert.ok(calls.every((call) => call.signal instanceof AbortSignal));
});

const invalidBodies = [
  ["null body", null], ["array body", []], ["string body", "hello"],
  ["object name", { name: { text: "Name" } }], ["array email", { email: ["a@example.com"] }],
  ["null optional field", { subject: null }], ["empty name", { name: "   " }],
  ["unknown inquiry", { project: "Buy now" }], ["empty message", { message: "\r\n " }],
  ["spam trap", { website: "https://spam.example" }], ["object spam trap", { website: {} }],
  ["long name", { name: "a".repeat(121) }], ["long email", { email: "a".repeat(255) }],
  ["long project", { project: "a".repeat(81) }], ["long subject", { subject: "a".repeat(201) }],
  ["long message", { message: "a".repeat(10001) }], ["long spam trap", { website: "a".repeat(101) }],
  ["name header injection", { name: "Name\r\nBcc: victim@example.com" }],
  ["subject header injection", { subject: "Hello\r\nBcc: victim@example.com" }],
  ["trailing subject newline", { subject: "Hello\n" }],
  ["email header injection", { email: "zoe@example.com\nCc: victim@example.com" }],
  ["null message byte", { message: "Hello\u0000world" }],
  ["multiple recipients", { email: "zoe@example.com,victim@example.com" }],
  ["display name address", { email: "Zoë <zoe@example.com>" }],
  ["invalid domain", { email: "zoe@example..com" }],
  ["invalid local part", { email: "zoe..scores@example.com" }],
  ["missing token", { "cf-turnstile-response": undefined }],
  ["array token", { "cf-turnstile-response": ["token"] }],
  ["empty token", { "cf-turnstile-response": " " }],
  ["oversized token", { "cf-turnstile-response": "a".repeat(2049) }],
];
for (const [label, overrides] of invalidBodies) {
  test(`rejects ${label} before any external request`, async (t) => {
    const body = overrides && !Array.isArray(overrides) && typeof overrides === "object" ? { ...valid(), ...overrides } : overrides;
    const { res, calls } = await submit(t, body);
    assert.equal(res.code, 400);
    assert.equal(calls.length, 0);
  });
}
test("rejects a large total payload", async (t) => {
  const { res, calls } = await submit(t, { ...valid(), extra: "a".repeat(32768) });
  assert.equal(res.code, 413);
  assert.equal(calls.length, 0);
});
test("rejects unsupported methods and content types", async (t) => {
  let result = await submit(t, valid(), { request: { method: "GET" } });
  assert.equal(result.res.code, 405);
  assert.equal(result.res.headers.Allow, "POST");
  assert.equal(result.calls.length, 0);
  result = await submit(t, valid(), { request: { headers: { "content-type": "text/plain" } } });
  assert.equal(result.res.code, 415);
  assert.equal(result.calls.length, 0);
});
for (const key of envKeys.filter((key) => key !== "VERCEL_ENV")) {
  test(`missing ${key} leaves delivery disabled`, async (t) => {
    delete process.env[key];
    const { res, calls } = await submit(t);
    assert.equal(res.code, 503);
    assert.equal(calls.length, 0);
  });
}
for (const verification of [
  { success: false, "error-codes": ["invalid-input-response"] },
  { success: false, "error-codes": ["timeout-or-duplicate"] },
  { ...verified(), hostname: "evil.example.com" },
  { ...verified(), action: "login" },
  { ...verified(), success: "true" },
]) {
  test(`failed or mismatched verification cannot send: ${JSON.stringify(verification)}`, async (t) => {
    const { res, calls, sends } = await submit(t, valid(), { verification });
    assert.equal(res.code, 403);
    assert.equal(calls.length, 1);
    assert.equal(sends.length, 0);
  });
}
test("a replay rejected by Cloudflare never reaches Resend", async (t) => {
  const first = await submit(t);
  assert.equal(first.sends.length, 1);
  const replay = await submit(t, valid(), { verification: { success: false, "error-codes": ["timeout-or-duplicate"] } });
  assert.equal(replay.res.code, 403);
  assert.equal(replay.sends.length, 0);
});
for (const options of [{ verifyStatus: 500 }, { verifyError: new DOMException("Timeout", "TimeoutError") }, { verification: null }]) {
  test(`verification service failure stops delivery: ${JSON.stringify(options)}`, async (t) => {
    const { res, sends } = await submit(t, valid(), options);
    assert.equal(res.code, 503);
    assert.equal(sends.length, 0);
  });
}
for (const options of [{ sendStatus: 429 }, { sendError: new Error("Private provider details") }]) {
  test("delivery failures return safely without automatic retries or sensitive logs", async (t) => {
    const { res, sends, logs } = await submit(t, valid(), options);
    assert.equal(res.code, 502);
    assert.equal(sends.length, 1);
    assert.doesNotMatch(JSON.stringify(logs), /private-test-secret|fresh-token|Zoë|Private provider details|@/);
  });
}
test("public configuration exposes only the site key", () => {
  const res = response();
  configHandler({ method: "GET" }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { siteKey: "public-test-site-key" });
  assert.equal(res.headers["Cache-Control"], "no-store");
});
test("public configuration rejects writes and missing settings", () => {
  let res = response();
  configHandler({ method: "POST" }, res);
  assert.equal(res.code, 405);
  assert.equal(res.headers.Allow, "GET");
  delete process.env.TURNSTILE_SECRET_KEY;
  res = response();
  configHandler({ method: "GET" }, res);
  assert.equal(res.code, 503);
});
for (const key of ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]) {
  test(`production refuses published test keys: ${key}`, async (t) => {
    process.env[key] = "1x00000000000000000000AA";
    const { res, calls } = await submit(t);
    assert.equal(res.code, 503);
    assert.equal(calls.length, 0);
  });
}
