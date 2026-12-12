export function setupContactForm({
  document = globalThis.document,
  window = globalThis.window,
  fetch = globalThis.fetch,
  FormData = globalThis.FormData,
} = {}) {
  const form = document.querySelector("[data-contact-form]");
  if (!form) return;
  const status = form.querySelector("[data-form-status]");
  const verificationStatus = form.querySelector("[data-verification-status]");
  const container = form.querySelector("[data-turnstile]");
  const retryButton = form.querySelector("[data-verification-retry]");
  const submitButton = form.querySelector("button[type=submit]");
  let token = "";
  let widgetId = null;
  let sending = false;
  let sent = false;
  let loading = false;

  const piece = new URLSearchParams(window.location.search).get("piece")?.trim();
  if (piece) {
    form.elements.namedItem("project").value = "Performance or score";
    form.elements.namedItem("subject").value = `Score acquisition inquiry — ${piece}`.slice(0, 200);
    form.elements.namedItem("message").value = `I am interested in acquiring ${piece} from the composer. Please share the available score and performance materials.`.slice(0, 10000);
  }

  function updateButton() {
    submitButton.disabled = !token || sending || sent;
  }

  function verificationFailed(message) {
    token = "";
    verificationStatus.textContent = message;
    retryButton.hidden = false;
    updateButton();
  }

  function resetVerification() {
    token = "";
    updateButton();
    try {
      verificationStatus.textContent = "Verifying…";
      window.turnstile.reset(widgetId);
    } catch {
      verificationFailed("Verification could not restart. Please retry or use the email link.");
    }
  }

  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = setTimeout(() => {
        script.remove();
        reject(new Error("Verification took too long to load."));
      }, 15000);
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => { clearTimeout(timeout); resolve(); };
      script.onerror = () => {
        clearTimeout(timeout);
        script.remove();
        reject(new Error("Verification could not load."));
      };
      document.head.append(script);
    });
  }

  async function initializeVerification() {
    if (loading || sent) return;
    if (widgetId !== null) {
      retryButton.hidden = true;
      resetVerification();
      return;
    }
    loading = true;
    retryButton.hidden = true;
    verificationStatus.textContent = "Loading verification…";
    try {
      const response = await fetch("/api/contact-config", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      const config = await response.json();
      if (!response.ok || typeof config.siteKey !== "string" || !config.siteKey) throw new Error("Form unavailable");
      await loadTurnstile();
      widgetId = window.turnstile.render(container, {
        sitekey: config.siteKey,
        action: "contact",
        theme: "light",
        size: container.clientWidth < 300 ? "compact" : "flexible",
        callback: (value) => {
          token = value;
          verificationStatus.textContent = "Verification complete.";
          retryButton.hidden = true;
          updateButton();
        },
        "expired-callback": () => { if (!sent && !sending) resetVerification(); },
        "error-callback": () => {
          verificationFailed("Verification failed. Please retry or use the email link.");
          return true;
        },
        "timeout-callback": () => verificationFailed("Verification timed out. Please retry or use the email link."),
      });
    } catch {
      verificationFailed("The form is temporarily unavailable. Please retry or use the email link.");
    } finally {
      loading = false;
    }
  }

  retryButton.addEventListener("click", initializeVerification);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending || sent || !form.reportValidity()) return;
    if (!token) {
      verificationStatus.textContent = "Please complete verification before sending.";
      return;
    }
    sending = true;
    updateButton();
    status.textContent = "Sending your message…";
    const data = Object.fromEntries(new FormData(form));
    data["cf-turnstile-response"] = token;
    try {
      const response = await fetch(form.action, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(20000),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 429) throw new Error("Too many attempts. Please wait 10 minutes before trying again, or use the email link.");
      if (!response.ok) throw new Error(result.error || "Your message could not be sent. Please try again or use the email link.");
      if (result.ok !== true) throw new Error("We could not confirm delivery. Please use the email link before sending again.");
      sent = true;
      token = "";
      form.reset();
      // This markup is fixed; visitor input and provider errors are never inserted as HTML.
      status.innerHTML = '<span class="form-status__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6.5 12.5 3.4 3.4 7.6-8"/></svg></span><span class="form-status__copy"><strong>Message sent</strong><span>Your message is on its way. Thank you for getting in touch.</span></span>';
      form.classList.add("is-sent");
      form.querySelector(".form-fields-shell").inert = true;
      status.focus();
      const section = document.querySelector("#contact-section");
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.requestAnimationFrame(() => {
        if (!section) return;
        const headerHeight = document.querySelector(".site-header")?.offsetHeight || 0;
        window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY - headerHeight, behavior: reducedMotion ? "auto" : "smooth" });
      });
    } catch (error) {
      status.textContent = error instanceof TypeError || error.name === "TimeoutError"
        ? "We could not confirm delivery. Please wait or use the email link before sending again."
        : error.message;
    } finally {
      sending = false;
      if (!sent) resetVerification();
      updateButton();
    }
  });
  updateButton();
  return initializeVerification();
}

if (typeof document !== "undefined") setupContactForm();
