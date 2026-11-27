// A small job board: a JSON API and one page. Run with `npm start`.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { findJob, loadJobs, searchJobs } from "./lib/jobs.js";
import { createSavedJobsStore, defaultSavedFile } from "./lib/saved-jobs.js";

const PORT = Number(process.env.PORT ?? 3000);
const MAX_BODY_BYTES = 16 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") {
    req.resume();
    throw new HttpError(415, "Use Content-Type: application/json.");
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        reject(new HttpError(413, "Request body must be 16 KiB or smaller."));
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      if (size > MAX_BODY_BYTES) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Request body must be valid JSON."));
      }
    });
    req.on("error", reject);
    req.on("aborted", () => reject(new HttpError(400, "Request was interrupted.")));
  });
}

export function createApp({ savedFile = process.env.SAVED_JOBS_FILE ?? defaultSavedFile } = {}) {
  const saved = createSavedJobsStore(savedFile);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/api/jobs") {
        const jobs = await loadJobs();
        return sendJson(res, 200, searchJobs(jobs, url.searchParams.get("q")));
      }
      if (req.method === "GET" && url.pathname === "/api/saved") {
        const jobs = await loadJobs();
        const ids = await saved.list();
        return sendJson(res, 200, ids.map((id) => findJob(jobs, id)).filter(Boolean));
      }
      if (req.method === "POST" && url.pathname === "/api/saved") {
        const body = await readJson(req);
        if (!body || Array.isArray(body) || typeof body.jobId !== "string" || !body.jobId.trim()) {
          throw new HttpError(400, "jobId must be a non-empty string.");
        }
        const job = findJob(await loadJobs(), body.jobId);
        if (!job) throw new HttpError(404, "Job not found.");
        const created = await saved.add(job.id);
        return sendJson(res, created ? 201 : 200, job);
      }
      if (req.method === "DELETE" && url.pathname.startsWith("/api/saved/")) {
        let jobId;
        try {
          jobId = decodeURIComponent(url.pathname.slice("/api/saved/".length));
        } catch {
          throw new HttpError(400, "Invalid job ID in URL.");
        }
        const job = findJob(await loadJobs(), jobId);
        if (!job) throw new HttpError(404, "Job not found.");
        await saved.remove(job.id);
        res.writeHead(204, { "cache-control": "no-store" });
        return res.end();
      }
      const staticFiles = {
        "/": ["index.html", "text/html"],
        "/app.js": ["app.js", "text/javascript"]
      };
      if (req.method === "GET" && Object.hasOwn(staticFiles, url.pathname)) {
        const [file, type] = staticFiles[url.pathname];
        const body = await readFile(new URL(`./public/${file}`, import.meta.url));
        res.writeHead(200, { "content-type": `${type}; charset=utf-8` });
        return res.end(body);
      }
      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      sendJson(res, 500, { error: "Could not complete the request. Please try again." });
    }
  });
}

// Started directly (npm start), not imported by a test.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(PORT, () => console.log(`Job board on http://localhost:${PORT}`));
}
