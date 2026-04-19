/**
 * Workday ATS — one-shot form fill.
 * Workday uses data-automation-id attributes for targeting.
 * Call: fillWorkday(profile)
 */
function fillWorkday(profile) {
  const results = { filled: [], skipped: [], errors: [] };

  function setVal(el, value) {
    if (!el) return false;
    try {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.value = value;
      }
      return true;
    } catch { return false; }
  }

  function fillByAutomation(automationId, value, label) {
    const el = document.querySelector(`[data-automation-id="${automationId}"] input, [data-automation-id="${automationId}"]`);
    if (el && el.tagName !== 'DIV') {
      if (setVal(el, value)) { results.filled.push(label); return true; }
    }
    results.skipped.push(label); return false;
  }

  function fillByLabel(labelText, value, label) {
    const labels = document.querySelectorAll('label');
    for (const lbl of labels) {
      if (lbl.textContent.trim().toLowerCase().includes(labelText.toLowerCase())) {
        const input = document.getElementById(lbl.htmlFor) || lbl.querySelector('input') || lbl.nextElementSibling?.querySelector('input');
        if (input && setVal(input, value)) { results.filled.push(label); return true; }
      }
    }
    results.skipped.push(label); return false;
  }

  // Workday automation IDs (common across most Workday instances)
  fillByAutomation('legalNameSection_firstName', profile.firstName, 'firstName');
  fillByAutomation('legalNameSection_lastName', profile.lastName, 'lastName');
  fillByAutomation('email', profile.email, 'email');
  fillByAutomation('phone-number', profile.phone, 'phone');

  if (profile.address) {
    fillByAutomation('addressSection_addressLine1', profile.address.street, 'street');
    fillByAutomation('addressSection_city', profile.address.city, 'city');
    fillByAutomation('addressSection_postalCode', profile.address.postal, 'postal');
  }

  // Fallbacks using label text
  fillByLabel('first name', profile.firstName, 'firstName_fallback');
  fillByLabel('last name', profile.lastName, 'lastName_fallback');
  fillByLabel('email', profile.email, 'email_fallback');
  fillByLabel('phone', profile.phone, 'phone_fallback');

  // Work authorization — click Yes radio if present
  const radios = document.querySelectorAll('input[type="radio"]');
  for (const radio of radios) {
    const container = radio.closest('[data-automation-id*="workAuth" i]') || radio.closest('[class*="authorization" i]');
    if (container) {
      const labelEl = radio.closest('label') || document.querySelector(`label[for="${radio.id}"]`);
      if (/yes/i.test(labelEl?.textContent || '')) {
        radio.click(); results.filled.push('workAuth');
      }
    }
  }

  return results;
}
