/**
 * Avature ATS — one-shot form fill.
 * Inject via browser_evaluate after navigating to the form.
 * Call: fillAvature(profile)
 */
function fillAvature(profile) {
  const results = { filled: [], skipped: [], errors: [] };

  function setNativeValue(el, value) {
    if (!el) return false;
    try {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
        || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function fillInput(selectors, value, label) {
    const sel = Array.isArray(selectors) ? selectors : [selectors];
    for (const s of sel) {
      const el = document.querySelector(s);
      if (el) {
        const ok = setNativeValue(el, value);
        if (ok) { results.filled.push(label); return true; }
      }
    }
    results.skipped.push(label);
    return false;
  }

  function clickRadio(groupLabel, answer) {
    // Find radiogroup by aria-label or legend text
    const groups = document.querySelectorAll('[role="radiogroup"]');
    for (const group of groups) {
      const groupText = (group.getAttribute('aria-label') || group.textContent || '').toLowerCase();
      if (groupText.includes(groupLabel.toLowerCase())) {
        const radios = group.querySelectorAll('input[type="radio"]');
        for (const radio of radios) {
          const label = radio.closest('label') || document.querySelector(`label[for="${radio.id}"]`);
          const labelText = (label?.textContent || '').trim().toLowerCase();
          if (labelText === answer.toLowerCase()) {
            radio.click();
            results.filled.push(`radio: ${groupLabel} → ${answer}`);
            return true;
          }
        }
      }
    }
    results.skipped.push(`radio: ${groupLabel}`);
    return false;
  }

  // ── Step detection ──────────────────────────────────────────────────────────
  const bodyText = document.body.innerText;
  const isStep1 = document.querySelector('input[type="file"]') !== null;
  const isStep3 = bodyText.includes('authorized to work') || bodyText.includes('EEO');
  const isStep2 = !isStep1 && !isStep3;

  if (isStep2 || (!isStep1 && !isStep3)) {
    // Personal info step
    fillInput(
      ['input[name*="first" i]', 'input[id*="first" i]', 'input[placeholder*="first" i]'],
      profile.firstName, 'firstName'
    );
    fillInput(
      ['input[name*="last" i]', 'input[id*="last" i]', 'input[placeholder*="last" i]'],
      profile.lastName, 'lastName'
    );
    fillInput(['input[type="email"]', 'input[name*="email" i]'], profile.email, 'email');
    fillInput(['input[type="tel"]', 'input[name*="phone" i]'], profile.phone, 'phone');

    if (profile.address) {
      fillInput(['input[name*="address" i]', 'input[id*="address" i]'], profile.address.street, 'street');
      fillInput(['input[name*="city" i]', 'input[id*="city" i]'], profile.address.city, 'city');
      fillInput(['input[name*="postal" i]', 'input[id*="postal" i]', 'input[name*="zip" i]'], profile.address.postal, 'postal');
    }
  }

  if (isStep3) {
    const legal = profile.legalAnswers;
    if (legal) {
      clickRadio('authorized to work', legal.workAuthorized ? 'Yes' : 'No');
      clickRadio('sponsorship', legal.needsSponsorship ? 'Yes' : 'No');
      clickRadio('previously been employed', legal.previouslyEmployed ? 'Yes' : 'No');
      clickRadio('18 or older', legal.isAdult ? 'Yes' : 'No');
    }
  }

  return results;
}
