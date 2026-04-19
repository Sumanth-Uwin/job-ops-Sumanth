/**
 * Lever ATS — one-shot form fill.
 * Lever forms use name attributes and clean HTML structure.
 * Call: fillLever(profile)
 */
function fillLever(profile) {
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

  function fill(selectors, value, label) {
    const sels = Array.isArray(selectors) ? selectors : [selectors];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el && setVal(el, value)) { results.filled.push(label); return true; }
    }
    results.skipped.push(label); return false;
  }

  // Lever standard field names
  fill('[name="name"]', `${profile.firstName} ${profile.lastName}`, 'fullName');
  fill('[name="email"]', profile.email, 'email');
  fill('[name="phone"]', profile.phone, 'phone');

  if (profile.address) {
    fill('[name="location"]', `${profile.address.city}, ${profile.address.province}, ${profile.address.country}`, 'location');
  }

  if (profile.linkedin) {
    fill('[name="urls[LinkedIn]"], [name*="linkedin" i]', profile.linkedin, 'linkedin');
  }

  // Org / company field (sometimes present)
  fill('[name="org"]', '', 'org');

  // Custom fields — work authorization
  const customRadios = document.querySelectorAll('.custom-question input[type="radio"]');
  for (const radio of customRadios) {
    const question = radio.closest('.custom-question')?.querySelector('label, legend')?.textContent?.toLowerCase() || '';
    const radioLabel = (radio.closest('label') || document.querySelector(`label[for="${radio.id}"]`))?.textContent?.trim();
    if (question.includes('authorized') || question.includes('work in')) {
      if (/yes/i.test(radioLabel || '')) { radio.click(); results.filled.push('workAuth'); }
    }
    if (question.includes('sponsor')) {
      if (/no/i.test(radioLabel || '')) { radio.click(); results.filled.push('sponsorship'); }
    }
  }

  // EEOC selects — decline all
  const eeocSelects = document.querySelectorAll('select[name*="gender" i], select[name*="race" i], select[name*="veteran" i]');
  for (const sel of eeocSelects) {
    const decline = Array.from(sel.options).find(o => /decline|prefer not/i.test(o.text));
    if (decline) { sel.value = decline.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  }

  return results;
}
