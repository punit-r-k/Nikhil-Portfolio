import { getContactConfig } from "../lib/contact-config.js";

export default function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed." });
  }
  const config = getContactConfig();
  if (!config) return response.status(503).json({ error: "Please use the email link while the form is unavailable." });
  // This is deliberately the only configuration value exposed to visitors.
  return response.status(200).json({ siteKey: config.siteKey });
}
