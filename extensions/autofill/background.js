/**
 * Background service worker — relays messages between popup/content and job-ops server.
 */

const SERVER = "http://localhost:3001/api/autofill";

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg).then(sendResponse).catch((err) => sendResponse({ error: err.message }));
  return true; // keep channel open for async response
});

async function handleMessage(msg) {
  switch (msg.type) {
    case "GET_JOBS":
      return fetchJson(`${SERVER}/jobs`);

    case "GET_PLAN":
      return fetchJson(`${SERVER}/plan/${msg.jobId}`);

    case "PREPARE":
      return fetchJson(`${SERVER}/prepare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds: msg.jobIds }),
      });

    case "MARK_APPLIED":
      return fetchJson(`${SERVER}/mark-applied/${msg.jobId}`, { method: "PATCH" });

    case "GET_PROFILE":
      return fetchJson(`${SERVER}/profile`);

    case "GET_RESUME_URL":
      return { url: `${SERVER}/resume/${msg.jobId}` };

    default:
      return { error: `Unknown message type: ${msg.type}` };
  }
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status}: ${text}`);
  }
  return res.json();
}
