# Nikhil Murali portfolio

Static HTML/CSS/JavaScript hosted on Vercel, with a Node.js contact endpoint using Resend.

## Activate the protected contact form

The form stays disabled until all configuration is present. Visitors can always use the email link. Pushing this code does not create a Cloudflare widget or supply its keys.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Turnstile → Add widget** and choose **Managed**. No DNS or hosting migration is required.
2. Add these hostnames (without schemes, paths, or wildcards):
   - `www.nikhilmurali.com`
   - `nikhilmurali.com`
   - `nikhil-portfolio-fawn.vercel.app`
3. In the Vercel `nikhil-portfolio` project, open **Settings → Environment Variables** and configure:

   | Variable | Value | Visibility |
   | --- | --- | --- |
   | `TURNSTILE_SITE_KEY` | Public site key from the widget | Config; exposed to visitors |
   | `TURNSTILE_SECRET_KEY` | Secret key from the widget | Secret; server-only |
   | `CONTACT_ALLOWED_HOSTNAMES` | `www.nikhilmurali.com,nikhilmurali.com,nikhil-portfolio-fawn.vercel.app` | Config |

   Keep the existing `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `CONTACT_TO_EMAIL`. Never paste real secrets into source files, issues, logs, or chat. Scope production values to Production.
4. Redeploy after saving the variables. `/api/contact-config` should return **only** the public site key. Load the contact page and make one controlled submission; verify it arrives only in the owner's inbox and Reply-To is the visitor's address.
5. For Preview, use a separate widget/key pair and add the exact stable preview hostname in both Cloudflare and `CONTACT_ALLOWED_HOSTNAMES`. Do not allow all `vercel.app` hosts. Prefer a test inbox for preview email delivery.

The browser fetches the public site key at runtime; it is not compiled into the HTML. Missing configuration or verification outages return 503 and never fall back to unverified sending. Published Cloudflare test keys are refused when `VERCEL_ENV=production`.

## Request protections

`POST /api/contact` accepts JSON and requires strings, valid lengths, an allowed inquiry type, one email address, an empty honeypot, and a Turnstile token. It rejects control characters in single-line fields while preserving Unicode, punctuation, and normal message line breaks. Total parsed JSON is limited to 32 KiB; the message limit is 10,000 characters, so heavily escaped or multibyte messages can hit the byte limit sooner.

Before sending, the server calls Cloudflare Siteverify with an 8-second timeout and checks success, hostname, and the `contact` action. Email uses plain text and server-controlled From/To with a validated Reply-To. There is no automatic CC, HTML rendering of visitor input, or automatic retry after uncertain delivery. Logs contain failure categories and status codes rather than message bodies, addresses, tokens, or secrets.

## Vercel rate limiting

The project has a logging-only rule named **Contact form rate limit**, ID `rule_contact_form_rate_limit_XvgY7D`. It matches exactly `POST /api/contact`, counts by IP in fixed 600-second windows, and logs above 20 requests. **Logging does not block requests.** Application-level verification remains active independently of the firewall rule.

Use the project's **Firewall → Traffic** view to review this rule's matches. Roll enforcement out separately:

1. Review production logging for legitimate traffic and shared-IP false positives.
2. Test blocking on Preview, with the rule scoped to the Preview environment. Preserve production observation while making the temporary preview change; Hobby allows only one rate-limit rule, so sequence these modes rather than duplicating the rate limiter.
3. After reviewing the preview results, set the production threshold to 5 requests per IP per 600 seconds, with the default **429** action. Inspect the path/method/environment conditions and publish the configuration in Vercel yourself.
4. Confirm the sixth request in a fresh fixed window receives 429 and that browsing the site is unaffected. The form supports JSON or HTML firewall error responses. Restore logging mode if real visitors are blocked.

Vercel API mutations can apply immediately, whereas CLI rule edits are staged. Review the current configuration before making changes; never replace the whole firewall configuration to add this rule. See [Vercel rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting).

## Development and verification

Use Node.js 22 or newer. There are no application or test dependencies.

```sh
npm test
```

Tests mock Cloudflare/Resend and exercise server validation, verification failures, missing configuration, delivery failures, and browser-form state transitions. They send no real email.

For local full-stack development, copy `.env.example` to the ignored `.env.local`, configure Development credentials, and run `vercel dev` from a machine with the Vercel CLI linked to this project. A plain static server cannot serve the API routes. Cloudflare provides [local test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/); keep them out of Production. The tests cover replay rejection responses, while actual token expiry and reuse must also be checked against Cloudflare on Preview.

Before enabling Production, verify a normal submission, missing/expired/reused tokens, widget failure, text retention after errors, mobile layout, and the direct email fallback. Check Resend usage and Vercel firewall logs over the next few days. To disable sending during an incident, remove the Turnstile secret and redeploy; the email link remains available.
