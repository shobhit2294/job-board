const list = document.getElementById("jobs");
const savedList = document.getElementById("saved-jobs");
const search = document.getElementById("search");
const jobsMessage = document.getElementById("jobs-message");
const savedMessage = document.getElementById("saved-message");
const actionMessage = document.getElementById("action-message");
const actionError = document.getElementById("action-error");
const retryJobs = document.getElementById("retry-jobs");
const retrySaved = document.getElementById("retry-saved");
const resultsCount = document.getElementById("results-count");
const savedCount = document.getElementById("saved-count");

let savedJobs = new Map();
let savedReady = false;
let searchRequest = 0;
const pending = new Set();

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { cache: "no-store", ...options });
  } catch {
    throw new Error("Could not reach the server. Please try again.");
  }
  if (response.status === 204) return null;
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response. Please try again.");
  }
  if (!response.ok) throw new Error(body.error || "The request failed. Please try again.");
  return body;
}

function jobCard(job, isSavedList = false) {
  const card = document.createElement("li");
  card.className = "job-card";
  const details = document.createElement("div");
  details.className = "job-details";
  const title = document.createElement("h3");
  title.textContent = job.title;
  const company = document.createElement("p");
  company.className = "company";
  company.textContent = job.company;
  const metadata = document.createElement("p");
  metadata.className = "metadata";
  const location = document.createElement("span");
  location.className = "location";
  location.textContent = job.location;
  const stipend = document.createElement("span");
  stipend.textContent = `Rs ${job.stipend.toLocaleString("en-IN")} / month`;
  metadata.append(location, stipend);
  details.append(title, company, metadata);

  const button = document.createElement("button");
  button.type = "button";
  button.dataset.jobId = job.id;
  button.dataset.title = job.title;
  if (isSavedList) {
    button.className = "remove";
    button.textContent = pending.has(job.id) ? "Removing…" : "Remove";
    button.disabled = pending.has(job.id) || !savedReady;
    button.setAttribute("aria-label", `Remove ${job.title} from saved jobs`);
    button.addEventListener("click", () => changeSaved(job, false));
  } else {
    button.addEventListener("click", () => changeSaved(job, true));
  }
  card.append(details, button);
  return card;
}

function updateSaveButtons() {
  for (const button of list.querySelectorAll("button")) {
    const isSaved = savedJobs.has(button.dataset.jobId);
    const isPending = pending.has(button.dataset.jobId);
    button.textContent = isPending ? (isSaved ? "Removing…" : "Saving…") : isSaved ? "Saved" : "Save";
    button.disabled = !savedReady || isPending || isSaved;
    button.setAttribute("aria-pressed", String(isSaved));
    button.setAttribute("aria-label", `${isSaved ? "Saved" : "Save"} ${button.dataset.title}`);
  }
}

function renderSaved() {
  // Keep keyboard focus near the removed item when its button disappears.
  const buttons = [...savedList.querySelectorAll("button")];
  const focusedIndex = buttons.indexOf(document.activeElement);
  const focusedId = focusedIndex < 0 ? null : buttons[focusedIndex].dataset.jobId;
  savedList.replaceChildren(...[...savedJobs.values()].map((job) => jobCard(job, true)));
  savedCount.textContent = `${savedJobs.size} saved`;
  savedMessage.textContent = savedJobs.size ? "" : "No saved jobs yet. Choose Save on a job to start your shortlist.";
  savedMessage.hidden = savedJobs.size > 0;
  if (focusedId !== null) {
    const nextButtons = [...savedList.querySelectorAll("button")];
    const next = nextButtons.find((button) => button.dataset.jobId === focusedId)
      ?? nextButtons[Math.min(focusedIndex, nextButtons.length - 1)];
    if (next && !next.disabled) next.focus();
    else document.getElementById("saved-heading").focus();
  }
}

async function loadJobs() {
  // Ignore slower responses for an earlier search term.
  const currentRequest = ++searchRequest;
  jobsMessage.hidden = false;
  jobsMessage.textContent = "Loading jobs…";
  retryJobs.hidden = true;
  list.setAttribute("aria-busy", "true");
  try {
    const jobs = await request(`/api/jobs?q=${encodeURIComponent(search.value)}`);
    if (currentRequest !== searchRequest) return;
    list.replaceChildren(...jobs.map((job) => jobCard(job)));
    updateSaveButtons();
    resultsCount.textContent = `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`;
    jobsMessage.textContent = jobs.length ? "" : "No jobs match your search. Try a different title, company or place.";
    jobsMessage.hidden = jobs.length > 0;
  } catch (error) {
    if (currentRequest !== searchRequest) return;
    list.replaceChildren();
    resultsCount.textContent = "";
    jobsMessage.textContent = `Could not load jobs. ${error.message}`;
    retryJobs.hidden = false;
  } finally {
    if (currentRequest === searchRequest) list.setAttribute("aria-busy", "false");
  }
}

async function loadSaved() {
  savedReady = false;
  updateSaveButtons();
  savedMessage.hidden = false;
  savedMessage.textContent = "Loading saved jobs…";
  retrySaved.hidden = true;
  savedList.setAttribute("aria-busy", "true");
  try {
    const jobs = await request("/api/saved");
    savedJobs = new Map(jobs.map((job) => [job.id, job]));
    savedReady = true;
    renderSaved();
  } catch (error) {
    savedMessage.textContent = `Could not load saved jobs. ${error.message}`;
    retrySaved.hidden = false;
  } finally {
    savedList.setAttribute("aria-busy", "false");
    updateSaveButtons();
  }
}

async function changeSaved(job, shouldSave) {
  if (!savedReady || pending.has(job.id) || (shouldSave && savedJobs.has(job.id))) return;
  pending.add(job.id);
  actionMessage.textContent = "";
  actionError.hidden = true;
  updateSaveButtons();
  if (!shouldSave) renderSaved();
  try {
    if (shouldSave) {
      const savedJob = await request("/api/saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.id }),
      });
      savedJobs.set(savedJob.id, savedJob);
    } else {
      await request(`/api/saved/${encodeURIComponent(job.id)}`, { method: "DELETE" });
      savedJobs.delete(job.id);
    }
    actionMessage.textContent = `${job.title} ${shouldSave ? "saved." : "removed from saved jobs."}`;
  } catch (error) {
    actionError.textContent = `Could not ${shouldSave ? "save" : "remove"} ${job.title}. ${error.message}`;
    actionError.hidden = false;
  } finally {
    pending.delete(job.id);
    renderSaved();
    updateSaveButtons();
  }
}

search.addEventListener("input", loadJobs);
retryJobs.addEventListener("click", loadJobs);
retrySaved.addEventListener("click", loadSaved);
loadJobs();
loadSaved();
