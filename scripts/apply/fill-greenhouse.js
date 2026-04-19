/**
 * Greenhouse ATS — one-shot form fill.
 * Greenhouse form fields use name attributes and standard inputs.
 * Call: fillGreenhouse(profile)
 */
function fillGreenhouse(profile) {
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

  function fill(sel, value, label) {
    const el = document.querySelector(sel);
    if (el && setVal(el, value)) { results.filled.push(label); return true; }
    results.skipped.push(label); return false;
  }

  function fillTextarea(sel, value, label) {
    const el = document.querySelector(sel);
    if (el) {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      results.filled.push(label); return true;
    }
    results.skipped.push(label); return false;
  }

  // Standard Greenhouse fields
  fill('#first_name', profile.firstName, 'firstName');
  fill('#last_name', profile.lastName, 'lastName');
  fill('#email', profile.email, 'email');
  fill('#phone', profile.phone, 'phone');

  // Location
  if (profile.address) {
    fill('#job_application_location', `${profile.address.city}, ${profile.address.province}`, 'location');
  }

  // LinkedIn URL
  if (profile.linkedin) {
    fill('#linkedin_url, input[name*="linkedin" i]', profile.linkedin, 'linkedin');
  }

  // Cover letter / additional info textarea
  fillTextarea('#cover_letter_text, textarea[name*="cover" i]', '', 'coverLetter');

  // Work authorization dropdowns/radios
  const authSelects = document.querySelectorAll('select[id*="work_auth" i], select[name*="authorized" i]');
  for (const sel of authSelects) {
    const yesOption = Array.from(sel.options).find(o => /yes/i.test(o.text));
    if (yesOption) { sel.value = yesOption.value; sel.dispatchEvent(new Event('change', { bubbles: true })); results.filled.push('workAuth'); }
  }

  // EEOC / demographic fields — leave as "prefer not to answer" or equivalent
  const eeocSelects = document.querySelectorAll('select[id*="gender" i], select[id*="race" i], select[id*="veteran" i], select[id*="disability" i]');
  for (const sel of eeocSelects) {
    const declineOption = Array.from(sel.options).find(o => /decline|prefer not|no answer/i.test(o.text));
    if (declineOption) { sel.value = declineOption.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  }

  return results;
}
