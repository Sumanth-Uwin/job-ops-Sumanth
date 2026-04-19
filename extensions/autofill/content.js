/**
 * Content script — injected into every page.
 * Safe-fill only: text, email, tel, textarea.
 * Skips selects/comboboxes/radios/checkboxes — too risky on Workday/React ATSs.
 */

if (!window.__jobopsListening) {
  window.__jobopsListening = true;
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "FILL_FORM") {
      fillForm(msg.plan, msg.resumeUrl)
        .then((r) => sendResponse({ ok: true, filled: r }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === "EXTRACT_FIELDS") {
      extractFields()
        .then((fields) => sendResponse({ fields }))
        .catch((err) => sendResponse({ error: err.message }));
      return true;
    }
  });
}

// ─── Field extraction ─────────────────────────────────────────────────────────

async function extractFields() {
  const fields = [];
  const seen = new Set();

  document.querySelectorAll("input, textarea").forEach((el) => {
    const t = (el.type || "text").toLowerCase();
    if (["hidden", "submit", "button", "file", "image", "reset"].includes(t)) return;
    const selector = getSelector(el);
    if (!selector || seen.has(selector)) return;
    seen.add(selector);
    fields.push({
      selector,
      label: getLabel(el),
      type: t === "radio" ? "radio" : t === "checkbox" ? "checkbox" : "text",
      required: el.required || el.getAttribute("aria-required") === "true",
      placeholder: el.placeholder || null,
    });
  });

  return fields;
}

// ─── Form filling ─────────────────────────────────────────────────────────────

async function fillForm(plan) {
  const answers = plan.answers || [];
  console.log(`[JobOps] plan has ${answers.length} answers. Labels:`, answers.map(a => a.label));
  let filled = 0;

  const lookup = new Map();
  for (const a of answers) {
    lookup.set(normalise(a.label), a);
  }

  // Only fill safe text-like inputs
  const safeTypes = new Set(["text", "email", "tel", "url", "number", "search", ""]);
  const inputs = [
    ...document.querySelectorAll("input, textarea"),
  ].filter((el) => {
    const t = (el.type || "text").toLowerCase();
    if (!["textarea"].includes(el.tagName.toLowerCase()) && !safeTypes.has(t)) return false;
    // Skip inputs inside combobox widgets (Workday, SmartRecruiters custom dropdowns)
    // Setting these directly triggers broken API calls
    if (el.closest("[role='combobox'], [role='listbox']")) return false;
    if (el.getAttribute("aria-autocomplete")) return false;
    return true;
  });

  // Labels that trigger cascading API calls on Workday/ATS address components
  const dangerLabels = new Set([
    "country", "province", "state", "territory", "province or territory",
    "region", "address line 1", "address line 2", "street address",
    "city", "postal code", "zip code", "zip", "phone device type",
    "country phone code", "phone extension",
  ]);

  for (const el of inputs) {
    const rawLabel = getLabel(el);
    const normLabel = normalise(rawLabel);
    if (dangerLabels.has(normLabel)) {
      console.log(`[JobOps] SKIPPED (address/location) "${rawLabel}"`);
      continue;
    }
    const answer = rawLabel ? findAnswer(lookup, rawLabel) : null;
    console.log(`[JobOps] <${el.tagName} name="${el.name}"> label="${rawLabel}" → ${answer ? `"${answer.value}"` : "no match"}`);
    if (!answer || !answer.value) continue;

    try {
      const ok = await safeSetValue(el, String(answer.value));
      if (ok) filled++;
    } catch {
      // skip — never crash the host page
    }
    await sleep(150);
  }

  return filled;
}

/**
 * Sets a value using React's internal native setter + InputEvent.
 * This is the standard trick for controlled React inputs — avoids execCommand
 * which can select/replace all page content and crash ATS apps like Workday.
 */
async function safeSetValue(el, value) {
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

  el.focus();
  await sleep(30);

  if (nativeSetter) {
    nativeSetter.call(el, value);
  } else {
    el.value = value;
  }

  // React listens for InputEvent with inputType="insertText" to update state.
  // Do NOT dispatch "change" — on Workday it triggers country/address API cascades.
  el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));

  return true;
}

// ─── Label resolution ─────────────────────────────────────────────────────────

function getLabel(el) {
  // 1. <label for="id">
  if (el.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl?.textContent) return cleanLabel(lbl.textContent);
  }
  // 2. aria-label / aria-labelledby
  const aria = el.getAttribute("aria-label");
  if (aria) return aria.trim();
  const lbId = el.getAttribute("aria-labelledby");
  if (lbId) {
    const parts = lbId.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim()).filter(Boolean);
    if (parts.length) return parts.join(" ");
  }
  // 3. Wrapped inside <label>
  const parentLabel = el.closest("label");
  if (parentLabel?.textContent) return cleanLabel(parentLabel.textContent);
  // 4. Preceding sibling label (SmartRecruiters pattern)
  let sib = el.previousElementSibling;
  while (sib) {
    if (sib.tagName === "LABEL" || sib.matches?.("[class*='label'],[data-qa*='label']")) {
      return cleanLabel(sib.textContent);
    }
    sib = sib.previousElementSibling;
  }
  // 5. Parent's preceding sibling label
  const parent = el.parentElement;
  if (parent) {
    const parentSib = parent.previousElementSibling;
    if (parentSib?.tagName === "LABEL" || parentSib?.matches?.("[class*='label']")) {
      return cleanLabel(parentSib.textContent);
    }
    // 6. First label child of grandparent
    const grandparent = parent.parentElement;
    if (grandparent) {
      const lbl = grandparent.querySelector("label");
      if (lbl && lbl !== parentLabel) return cleanLabel(lbl.textContent);
    }
  }
  // 7. Walk up to 5 ancestor levels, grab first label/legend/[class*=label] text
  let ancestor = el.parentElement;
  for (let i = 0; i < 5 && ancestor; i++) {
    const lbl = ancestor.querySelector("label, legend, [class*='label'], [class*='Label'], [data-qa*='label']");
    if (lbl && lbl !== parentLabel && lbl.textContent?.trim()) {
      return cleanLabel(lbl.textContent);
    }
    // Also check if the ancestor itself is a label-like element
    if (ancestor.tagName === "LABEL" || ancestor.tagName === "LEGEND") {
      return cleanLabel(ancestor.textContent);
    }
    ancestor = ancestor.parentElement;
  }
  // 8. placeholder → name → id
  return el.placeholder || el.name || el.id || "";
}

function cleanLabel(text) {
  // Remove required asterisks and extra whitespace
  return (text || "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
}

function getSelector(el) {
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.name) return `[name="${CSS.escape(el.name)}"]`;
  return null;
}

function findAnswer(lookup, rawLabel) {
  const key = normalise(rawLabel);
  if (lookup.has(key)) return lookup.get(key);
  for (const [k, v] of lookup) {
    if (key.includes(k) || k.includes(key)) return v;
  }
  return null;
}

function normalise(str) {
  return (str || "").toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
