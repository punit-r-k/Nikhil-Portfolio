import { getContactConfig } from "../lib/contact-config.js";

const inquiryTypes = new Set([
  "Performance or score", "Film or media", "Recording project", "Lessons", "General inquiry",
]);
const singleLineControls = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const messageControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

function validEmail(email) {
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  return local.length <= 64 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
    && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..")
    && domain.length <= 253 && domain.includes(".")
    && domain.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method not allowed." });
  }
  if (request.headers?.["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return response.status(415).json({ error: "Please submit the contact form as JSON." });
  }
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return response.status(400).json({ error: "Invalid form submission." });
  }
  if (Buffer.byteLength(JSON.stringify(body), "utf8") > 32768) {
    return response.status(413).json({ error: "Your message is too large. Please shorten it." });
  }

  const fields = {};
  const limits = { name: 120, email: 254, project: 80, subject: 200, message: 10000, website: 100 };
  for (const [key, max] of Object.entries(limits)) {
    const value = body[key] === undefined && (key === "subject" || key === "website") ? "" : body[key];
    const controls = key === "message" ? messageControls : singleLineControls;
    if (typeof value !== "string" || value.length > max || controls.test(value)) {
      return response.status(400).json({ error: `Please check the ${key} field and its length.` });
    }
    fields[key] = value.trim();
  }
  if (fields.website) return response.status(400).json({ error: "Unable to send your message." });
  const { name, email, project, message } = fields;
  if (!name || !message || !inquiryTypes.has(project) || !validEmail(email)) {
    return response.status(400).json({ error: "Please complete all required fields with a valid email." });
  }
  const token = body["cf-turnstile-response"];
  if (typeof token !== "string" || !token.trim() || token.length > 2048) {
    return response.status(400).json({ error: "Please complete the verification and try again." });
  }
  const config = getContactConfig();
  if (!config) {
    console.warn("contact: configuration_missing");
    return response.status(503).json({ error: "The form is temporarily unavailable. Please use the email link." });
  }

  let verification;
  try {
    const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: config.secretKey, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!result.ok) throw new Error("Verification service rejected request");
    verification = await result.json();
    if (!verification || typeof verification !== "object") throw new Error("Invalid verification response");
  } catch {
    console.warn("contact: verification_unavailable");
    return response.status(503).json({ error: "Verification is temporarily unavailable. Please try again or use the email link." });
  }
  if (verification.success !== true || verification.action !== "contact"
      || !config.hostnames.includes(verification.hostname)) {
    console.warn("contact: verification_rejected");
    return response.status(403).json({ error: "Verification failed or expired. Please verify again." });
  }

  const subject = fields.subject || `Portfolio inquiry from ${name}`;
  const text = [`Name: ${name}`, `Email: ${email}`, `Project type: ${project}`, "", message].join("\n");
  try {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL, to: [process.env.CONTACT_TO_EMAIL], reply_to: email, subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) {
      // Provider responses can contain addresses or message content; do not log them.
      console.warn("contact: delivery_rejected", result.status);
      return response.status(502).json({ error: "Your message could not be sent. Please try again or use the email link." });
    }
  } catch {
    // Delivery may have succeeded before a timeout. Never retry automatically.
    console.warn("contact: delivery_unknown");
    return response.status(502).json({ error: "We could not confirm delivery. Please wait or use the email link before sending again." });
  }
  return response.status(200).json({ ok: true });
}
