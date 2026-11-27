# Job board — saved jobs

A small job board for an insiderOne work sample, extended with saved jobs.
All jobs and companies are fictional. No personal data is used.

## Run it

You need **Node 20 or newer**. Open a terminal in this project folder. There are
no packages to install.

To start the job board, run `npm start` in the terminal. Then open
http://localhost:3000 in your web browser.

To check that everything works correctly, run `npm test` in the terminal.

The server uses port `3000` by default; set `PORT` to use another port.

## What is here

- `server.js`: the web server, JSON API, and request validation.
- `lib/jobs.js`: loading, searching, and looking up jobs.
- `lib/saved-jobs.js`: reading and writing saved job IDs.
- `jobs.json`: the original fictional jobs.
- `public/`: the page and its script.
- `test/`: tests using Node's built-in test runner.

## What was built

- Every job result has a **Save** button. Saved jobs appear in a separate
  **Saved jobs** list on the same page, with **Remove** buttons.
- Saving an already saved job keeps one copy. Search results reflect saved
  state, and searching does not filter the saved list.
- The page handles loading, empty results, pending requests, and errors.
- Saved IDs persist in `data/saved-jobs.json`, created automatically on the
  first save. They survive page reloads and server restarts using the same file.
  Set `SAVED_JOBS_FILE` to use another file. Stop the server and delete that file
  to reset the demo.

### API

| Request | Result |
| --- | --- |
| `GET /api/jobs?q=remote` | `200`: matching jobs, as in the starter. |
| `GET /api/saved` | `200`: an array of saved job objects; initially `[]`. |
| `POST /api/saved` with JSON `{ "jobId": "j1" }` | `201` for a new save, or `200` if already saved; returns the job object. |
| `DELETE /api/saved/j1` | `204`, with no response body. Removing a known job that is already unsaved also returns `204`. |

POST requests must use `Content-Type: application/json`. Errors return JSON
such as `{ "error": "..." }`: `400` for malformed JSON or an invalid body,
`404` for an unknown job ID, `415` for an unsupported content type, and `413`
for a body larger than 16 KiB. File errors return `500` without crashing the
server or replacing existing data with an empty list.

### Tests and a quick manual check

Run `npm test`. The suite covers the original job search plus saving, listing,
duplicate saves, removal, invalid requests, persistence across server instances,
concurrent saves, and storage failures. Tests use temporary directories and
available local ports, so they do not alter the demo's saved jobs.

For a manual check: save two jobs, search for a different job, and confirm both
saved jobs remain listed. Reload the page, then restart the server and reload
again. Remove a saved job and reload once more to confirm the removal persists.

### One decision and what comes next

The file stores **job IDs rather than copies of job records**, so `jobs.json`
remains the source for titles, companies, locations, and stipends. Writes are
serialized within one server process and replace the file through a temporary
file, so overlapping requests do not lose saves or expose partial JSON.

This sample has one shared saved list and is intended for one server process.
Next, add user accounts and a separate list per user; use a database with a
unique `(userId, jobId)` constraint if multiple server processes are needed.

### Tool disclosure

ChatGPT generated the saved-jobs storage module and API, the page changes,
the new tests, and this README. Changes to the supplied starter add persistent
saving and removal, duplicate protection, input validation, serialized file
writes, and loading/error feedback. The original fictional jobs, search
functions, and dependency-free run commands were retained. The generated
implementation was reviewed and checked with automated tests during this
session.
