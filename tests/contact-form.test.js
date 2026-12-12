import assert from "node:assert/strict";
import { test } from "node:test";
import { setupContactForm } from "../assets/contact-form.js";

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
function element(extra = {}) {
  return {
    textContent: "", hidden: false, disabled: false, events: {},
    addEventListener(type, fn) { this.events[type] = fn; },
    focus() { this.focused = true; },
    ...extra,
  };
}
async function fixture({ configStatus = 200, query = "", scriptError = false, width = 400 } = {}) {
  const fields = new Map(Object.entries({ name: "Zoë", email: "zoe@example.com", project: "General inquiry", subject: "Hello", message: "A real inquiry", website: "" }).map(([key, value]) => [key, { value }]));
  const nodes = {
    "[data-form-status]": element(), "[data-verification-status]": element(),
    "[data-turnstile]": element({ clientWidth: width }), "[data-verification-retry]": element(),
    "button[type=submit]": element(), ".form-fields-shell": element(),
  };
  const form = element({
    action: "https://www.example.com/api/contact", elements: { namedItem: (key) => fields.get(key) },
    querySelector: (selector) => nodes[selector], reportValidity: () => true,
    classList: { add(value) { this.value = value; } },
    reset() { this.resetCount = (this.resetCount || 0) + 1; fields.forEach((field) => { field.value = ""; }); },
  });
  const calls = [];
  const turnstile = {
    render(container, options) { this.options = options; return "widget-id"; },
    reset(id) { assert.equal(id, "widget-id"); this.resets = (this.resets || 0) + 1; },
  };
  const win = { location: { search: query }, turnstile,
    matchMedia: () => ({ matches: true }), requestAnimationFrame: (fn) => fn(),
  };
  if (scriptError) delete win.turnstile;
  const doc = {
    querySelector: (selector) => selector === "[data-contact-form]" ? form : null,
    createElement: () => element({ remove() { this.removed = true; } }),
    head: { append(script) { script.onerror(); } },
  };
  const state = { sendResponse: reply({ ok: true }), nodes, form, fields, turnstile, calls, win };
  state.send = () => form.events.submit({ preventDefault() {} });
  state.ready = setupContactForm({ document: doc, window: win,
    FormData: class { constructor() { return [...fields].map(([key, field]) => [key, field.value]); } },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url === "/api/contact-config") return reply({ siteKey: "public-key" }, configStatus);
      if (state.sendError) throw state.sendError;
      return state.sendResponse;
    },
  });
  await state.ready;
  return state;
}

test("Send stays disabled until verified and direct unverified submits make no POST", async () => {
  const f = await fixture();
  assert.equal(f.nodes["button[type=submit]"].disabled, true);
  await f.send();
  assert.equal(f.calls.length, 1);
  assert.equal(f.turnstile.options.action, "contact");
  f.turnstile.options.callback("token");
  assert.equal(f.nodes["button[type=submit]"].disabled, false);
});
test("successful submissions include the token and show an accessible confirmation", async () => {
  const f = await fixture();
  f.turnstile.options.callback("token");
  await f.send();
  const payload = JSON.parse(f.calls[1].options.body);
  assert.equal(payload["cf-turnstile-response"], "token");
  assert.equal(payload.message, "A real inquiry");
  assert.equal(f.form.resetCount, 1);
  assert.equal(f.form.classList.value, "is-sent");
  assert.equal(f.nodes[".form-fields-shell"].inert, true);
  assert.equal(f.nodes["[data-form-status]"].focused, true);
  assert.match(f.nodes["[data-form-status]"].innerHTML, /Message sent/);
  assert.doesNotMatch(f.nodes["[data-form-status]"].innerHTML, /copy (?:will|should)|inbox/);
  await f.send();
  assert.equal(f.calls.length, 2);
});
test("duplicate clicks cannot initiate a second pending request", async () => {
  const f = await fixture();
  let resolveDelivery;
  f.sendResponse = new Promise((resolve) => { resolveDelivery = resolve; });
  f.turnstile.options.callback("token");
  const pending = f.send();
  assert.equal(f.nodes["button[type=submit]"].disabled, true);
  await f.send();
  assert.equal(f.calls.length, 2);
  resolveDelivery(reply({ ok: true }));
  await pending;
});
test("server errors preserve text, render errors as text, and require a fresh token", async () => {
  const f = await fixture();
  f.sendResponse = reply({ error: "<img src=x onerror=alert(1)>" }, 403);
  f.turnstile.options.callback("old-token");
  await f.send();
  assert.equal(f.fields.get("message").value, "A real inquiry");
  assert.equal(f.form.resetCount, undefined);
  assert.equal(f.nodes["[data-form-status]"].textContent, "<img src=x onerror=alert(1)>");
  assert.equal(f.nodes["[data-form-status]"].innerHTML, undefined);
  assert.equal(f.turnstile.resets, 1);
  assert.equal(f.nodes["button[type=submit]"].disabled, true);
  f.turnstile.options.callback("new-token");
  f.sendResponse = reply({ ok: true });
  await f.send();
  assert.equal(JSON.parse(f.calls[2].options.body)["cf-turnstile-response"], "new-token");
});
test("rate-limited responses have a useful message even when the firewall returns HTML", async () => {
  const f = await fixture();
  f.sendResponse = { ...reply({}, 429), json: async () => { throw new SyntaxError("HTML response"); } };
  f.turnstile.options.callback("token");
  await f.send();
  assert.match(f.nodes["[data-form-status]"].textContent, /wait 10 minutes/);
  assert.equal(f.fields.get("message").value, "A real inquiry");
});
test("network failure warns about unconfirmed delivery without automatically resending", async () => {
  const f = await fixture();
  f.sendError = new TypeError("Network unavailable");
  f.turnstile.options.callback("token");
  await f.send();
  assert.match(f.nodes["[data-form-status]"].textContent, /could not confirm delivery/);
  assert.equal(f.calls.length, 2);
});
test("expiry resets verification and prevents use of a stale token", async () => {
  const f = await fixture();
  f.turnstile.options.callback("token");
  f.turnstile.options["expired-callback"]();
  await f.send();
  assert.equal(f.calls.length, 1);
  assert.equal(f.turnstile.resets, 1);
  assert.equal(f.nodes["button[type=submit]"].disabled, true);
});
test("widget failure offers a retry that resets verification", async () => {
  const f = await fixture();
  f.turnstile.options["error-callback"]();
  assert.equal(f.nodes["[data-verification-retry]"].hidden, false);
  await f.nodes["[data-verification-retry]"].events.click();
  assert.equal(f.turnstile.resets, 1);
});
for (const options of [{ configStatus: 503 }, { scriptError: true }]) {
  test(`unavailable setup keeps Send disabled and offers email/retry: ${JSON.stringify(options)}`, async () => {
    const f = await fixture(options);
    assert.equal(f.nodes["button[type=submit]"].disabled, true);
    assert.equal(f.nodes["[data-verification-retry]"].hidden, false);
    assert.match(f.nodes["[data-verification-status]"].textContent, /email link/);
  });
}
test("score inquiries stay prefilled using form values rather than HTML", async () => {
  const f = await fixture({ query: "?piece=%3Cscript%3Ealert(1)%3C%2Fscript%3E" });
  assert.equal(f.fields.get("project").value, "Performance or score");
  assert.match(f.fields.get("subject").value, /<script>alert\(1\)<\/script>/);
});
test("narrow forms use the compact widget", async () => {
  const f = await fixture({ width: 240 });
  assert.equal(f.turnstile.options.size, "compact");
});
