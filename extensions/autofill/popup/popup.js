/**
 * Popup controller for JobOps Autofill extension.
 *
 * - Shows job queue with autofill status badges
 * - "Fill This Form" — fills the active tab's form using the selected job's plan
 * - "Prepare Selected" — triggers server-side plan generation for checked jobs
 * - Polls for status updates while jobs are preparing
 */

const $ = (id) => document.getElementById(id);

let jobs = [];
let selectedJobId = null;
let pollTimer = null;

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  await loadJobs();
  await detectCurrentPage();

  $("fill-btn").addEventListener("click", onFill);
  $("prepare-btn").addEventListener("click", onPrepare);
  $("refresh-btn").addEventListener("click", async () => { await loadJobs(); await detectCurrentPage(); });
  $("open-btn").addEventListener("click", () => chrome.tabs.create({ url: "http://localhost:3001" }));
});

// ─── Job list ─────────────────────────────────────────────────────────────────

async function loadJobs() {
  try {
    const res = await send({ type: "GET_JOBS" });
    jobs = res.data?.jobs || res.jobs || [];
    renderJobs();
    schedulePollIfNeeded();
  } catch (err) {
    $("job-list").innerHTML = `<div class="empty">Could not connect to JobOps server.<br>${err.message}</div>`;
  }
}

function renderJobs() {
  const list = $("job-list");
  if (jobs.length === 0) {
    list.innerHTML = '<div class="empty">No jobs in queue.<br>Run the pipeline in JobOps first.</div>';
    return;
  }

  list.innerHTML = jobs.map((j) => `
    <div class="job-item ${j.id === selectedJobId ? 'selected' : ''}" data-id="${j.id}">
      <div class="job-check"></div>
      <div class="job-info">
        <div class="job-title" title="${esc(j.title)}">${esc(j.title)}</div>
        <div class="job-company">${esc(j.employer)}</div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:3px">
        <span class="badge ${badgeClass(j.autofillStatus)}">${badgeLabel(j.autofillStatus)}</span>
        ${j.suitabilityScore ? `<span class="job-score">${Math.round(j.suitabilityScore)}%</span>` : ""}
      </div>
    </div>
  `).join("");

  list.querySelectorAll(".job-item").forEach((el) => {
    el.addEventListener("click", () => selectJob(el.dataset.id));
  });
}

function selectJob(id) {
  selectedJobId = selectedJobId === id ? null : id;
  renderJobs();
  updateFillButton();
}

function badgeClass(status) {
  if (status === "ready") return "badge-ready";
  if (status === "preparing") return "badge-preparing";
  if (status === "error") return "badge-error";
  return "badge-none";
}

function badgeLabel(status) {
  if (status === "ready") return "Ready";
  if (status === "preparing") return "⏳ Preparing";
  if (status === "error") return "Error";
  return "Queue";
}

// ─── Page detection ───────────────────────────────────────────────────────────

async function detectCurrentPage() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url || "";
    const pageStatus = $("page-status");

    const isAppForm = isApplicationForm(url);
    pageStatus.textContent = isAppForm ? "Form detected ✓" : "No form detected";

    updateFillButton(isAppForm);
  } catch {
    $("page-status").textContent = "—";
  }
}

function isApplicationForm(url) {
  const patterns = [
    /greenhouse\.io/,
    /lever\.co/,
    /ashbyhq\.com/,
    /myworkday\.com/,
    /linkedin\.com\/jobs/,
    /jobvite\.com/,
    /smartrecruiters\.com/,
    /icims\.com/,
    /taleo\.net/,
    /careers\.ibm\.com/,
    /jobs\.cisco\.com/,
    /amazon\.jobs/,
    /microsoft\.com\/en-us\/careers/,
    /google\.com\/about\/careers/,
    /workday\.com/,
    /apply\./,
    /\/apply/,
    /\/application/,
    /JobApplication/,
    /jobapply/i,
    /careers\./,
    /jobs\./,
  ];
  return patterns.some((p) => p.test(url));
}

function updateFillButton(isForm) {
  const btn = $("fill-btn");
  const hasJob = !!selectedJobId;
  const job = jobs.find((j) => j.id === selectedJobId);
  const isReady = job?.autofillStatus === "ready";

  if (!isForm && isForm !== undefined) {
    $("fill-label").textContent = "No form detected on this page";
    btn.disabled = true;
    return;
  }

  if (!hasJob) {
    $("fill-label").textContent = "Select a job to fill";
    btn.disabled = true;
    return;
  }

  if (!isReady) {
    $("fill-label").textContent = "Prepare plan first";
    btn.disabled = true;
    return;
  }

  $("fill-label").textContent = "Fill This Form";
  btn.disabled = false;
}

// ─── Fill action ──────────────────────────────────────────────────────────────

async function onFill() {
  if (!selectedJobId) return;

  setStatus("info", "Fetching fill plan...");
  setFillLoading(true);

  try {
    const planRes = await send({ type: "GET_PLAN", jobId: selectedJobId });
    const plan = planRes.data?.plan || planRes.plan;
    const planStatus = planRes.data?.status || planRes.status;
    if (planStatus !== "ready" || !plan) {
      setStatus("error", planRes.data?.error || planRes.error || "Plan not ready. Click Prepare first.");
      return;
    }

    const resumeRes = await send({ type: "GET_RESUME_URL", jobId: selectedJobId });
    const resumeUrl = resumeRes.url;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    }).catch(() => {}); // already injected is fine
    const result = await chrome.tabs.sendMessage(tab.id, {
      type: "FILL_FORM",
      plan,
      resumeUrl,
    });

    if (result?.ok) {
      setStatus("success", `✓ Filled ${result.filled} fields. Review and submit.`);
      // Mark applied after user submits — we can't detect submission reliably
      // Extension marks applied via the "Mark Applied" button (see footer)
    } else {
      setStatus("error", result?.error || "Fill failed.");
    }
  } catch (err) {
    setStatus("error", err.message);
  } finally {
    setFillLoading(false);
  }
}

function setFillLoading(loading) {
  const btn = $("fill-btn");
  const icon = $("fill-icon");
  if (loading) {
    icon.innerHTML = '<div class="spinner"></div>';
    btn.disabled = true;
  } else {
    icon.textContent = "⚡";
    updateFillButton();
  }
}

// ─── Prepare action ───────────────────────────────────────────────────────────

async function onPrepare() {
  const toPrep = selectedJobId
    ? [selectedJobId]
    : jobs.filter((j) => !j.autofillStatus || j.autofillStatus === "error").map((j) => j.id).slice(0, 10);

  if (toPrep.length === 0) {
    setStatus("info", "No jobs to prepare.");
    return;
  }

  setStatus("info", `Preparing ${toPrep.length} job(s)...`);

  try {
    await send({ type: "PREPARE", jobIds: toPrep });
    setStatus("info", `Generating plans for ${toPrep.length} job(s). Badges will update when ready.`);
    setTimeout(() => loadJobs(), 3000);
    schedulePollIfNeeded();
  } catch (err) {
    setStatus("error", err.message);
  }
}

// ─── Polling ──────────────────────────────────────────────────────────────────

function schedulePollIfNeeded() {
  const hasPreparing = jobs.some((j) => j.autofillStatus === "preparing");
  if (!hasPreparing) {
    clearInterval(pollTimer);
    pollTimer = null;
    return;
  }
  if (!pollTimer) {
    pollTimer = setInterval(async () => {
      await loadJobs();
      if (!jobs.some((j) => j.autofillStatus === "preparing")) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }, 3000);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function setStatus(type, msg) {
  const bar = $("status-bar");
  bar.className = `status-bar ${type}`;
  bar.textContent = msg;
}

const SERVER = "http://localhost:3001/api/autofill";

async function send(msg) {
  switch (msg.type) {
    case "GET_JOBS":
      return fetchJson(`${SERVER}/jobs`);
    case "GET_PLAN":
      return fetchJson(`${SERVER}/plan/${msg.jobId}`);
    case "PREPARE":
      return fetchJson(`${SERVER}/prepare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds: msg.jobIds, force: true }),
      });
    case "MARK_APPLIED":
      return fetchJson(`${SERVER}/mark-applied/${msg.jobId}`, { method: "PATCH" });
    case "GET_RESUME_URL":
      return { url: `${SERVER}/resume/${msg.jobId}` };
    default:
      throw new Error(`Unknown type: ${msg.type}`);
  }
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return res.json();
}

function esc(str) {
  return (str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
