export function getContactConfig() {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  const hostnames = (process.env.CONTACT_ALLOWED_HOSTNAMES || "")
    .split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!siteKey || !secretKey || !hostnames.length
      || !/^[a-z0-9_-]+$/i.test(siteKey)
      || hostnames.some((host) => !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) || host.includes(".."))
      || !process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL || !process.env.CONTACT_TO_EMAIL) {
    return null;
  }
  // Cloudflare's published test keys must never enable a production form.
  if (process.env.VERCEL_ENV === "production"
      && (/^[123]x0{10,}/.test(siteKey) || /^[123]x0{10,}/.test(secretKey))) return null;
  return { siteKey, secretKey, hostnames };
}
