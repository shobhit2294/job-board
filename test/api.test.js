import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server.js";
import { loadJobs } from "../lib/jobs.js";

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

// Every test has its own file and ephemeral port, including restart tests.
async function fixture(t, prepare) {
  const directory = await mkdtemp(join(tmpdir(), "job-board-api-"));
  const savedFile = join(directory, "saved.json");
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(close));
    await rm(directory, { recursive: true, force: true });
  });
  if (prepare) await prepare({ directory, savedFile });

  async function start(file = savedFile) {
    const server = createApp({ savedFile: file });
    servers.push(server);
    const base = await listen(server);
    return {
      server,
      get: (path = "/api/saved") => fetch(`${base}${path}`),
      save: (jobId) => fetch(`${base}/api/saved`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId }),
      }),
      remove: (jobId) => fetch(`${base}/api/saved/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
      }),
      post: (body, headers = { "content-type": "application/json" }) =>
        fetch(`${base}/api/saved`, { method: "POST", headers, body }),
    };
  }

  return { directory, savedFile, start };
}

async function assertError(response, status) {
  assert.equal(response.status, status);
  assert.match(response.headers.get("content-type"), /application\/json/);
  const body = await response.json();
  assert.equal(typeof body.error, "string");
  assert.ok(body.error.trim().length > 0, "the response explains the error");
  return body.error;
}

test("saved jobs starts empty when the data file does not exist", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const response = await app.get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

test("saving returns the job, lists full details, and keeps one copy", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const [job] = await loadJobs();

  const first = await app.save(job.id);
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), job);
  const duplicate = await app.save(job.id);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), job);

  const saved = await app.get();
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), [job]);
});

test("removing one saved job preserves the others and is repeatable", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const jobs = await loadJobs();
  await app.save("j1");
  await app.save("j2");

  for (let attempt = 0; attempt < 2; attempt++) {
    const removed = await app.remove("j1");
    assert.equal(removed.status, 204);
    assert.equal(await removed.text(), "");
  }
  assert.deepEqual(await (await app.get()).json(), [jobs.find((job) => job.id === "j2")]);

  await app.remove("j2");
  assert.deepEqual(await (await app.get()).json(), []);
  assert.equal((await app.save("j1")).status, 201, "a removed job can be saved again");
});

test("saves and removals survive fresh server instances using the same file", async (t) => {
  const { start } = await fixture(t);
  let app = await start();
  assert.equal((await app.save("j1")).status, 201);
  assert.equal((await app.save("j2")).status, 201);
  await close(app.server);

  app = await start();
  assert.deepEqual((await (await app.get()).json()).map((job) => job.id), ["j1", "j2"]);
  assert.equal((await app.remove("j1")).status, 204);
  await close(app.server);

  app = await start();
  assert.deepEqual((await (await app.get()).json()).map((job) => job.id), ["j2"]);
});

test("unknown job IDs return clear errors without changing saved jobs", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  await app.save("j1");
  for (const jobId of ["missing-job", " j1 "]) {
    assert.match(await assertError(await app.save(jobId), 404), /job/i);
    assert.match(await assertError(await app.remove(jobId), 404), /job/i);
  }
  assert.deepEqual((await (await app.get()).json()).map((job) => job.id), ["j1"]);
});

test("invalid JSON and invalid jobId values return 400, then valid requests still work", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const bodies = [
    ["malformed JSON", '{"jobId":'],
    ["empty body", ""],
    ["missing jobId", "{}"],
    ["null body", "null"],
    ["array body", "[]"],
    ["string body", '"j1"'],
    ["null jobId", '{"jobId":null}'],
    ["number jobId", '{"jobId":1}'],
    ["array jobId", '{"jobId":["j1"]}'],
    ["empty jobId", '{"jobId":""}'],
    ["blank jobId", '{"jobId":"  "}'],
  ];
  for (const [name, body] of bodies) {
    await t.test(name, async () => {
      await assertError(await app.post(body), 400);
    });
  }
  assert.deepEqual(await (await app.get()).json(), []);
  assert.equal((await app.save("j1")).status, 201);
});

test("POST requires JSON content type and accepts its charset parameter", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const body = JSON.stringify({ jobId: "j1" });
  await assertError(await app.post(body, { "content-type": "text/plain" }), 415);
  // A byte body avoids fetch automatically adding a text/plain content type.
  await assertError(await app.post(Buffer.from(body), {}), 415);
  const valid = await app.post(body, { "content-type": "application/json; charset=utf-8" });
  assert.equal(valid.status, 201);
});

test("an oversized request returns 413 and does not save a job", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const body = JSON.stringify({ jobId: "j1", padding: "x".repeat(16 * 1024) });
  await assertError(await app.post(body), 413);
  assert.deepEqual(await (await app.get()).json(), []);
  assert.equal((await app.save("j1")).status, 201);
});

test("concurrent saves neither duplicate the same ID nor lose different IDs", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  const jobs = await loadJobs();
  const requests = ["j1", "j1", "j1", ...jobs.map((job) => job.id)];
  const responses = await Promise.all(requests.map((id) => app.save(id)));
  for (const response of responses) {
    assert.ok([200, 201].includes(response.status));
    await response.json();
  }
  assert.equal(responses.filter((response) => response.status === 201).length, jobs.length);
  const saved = await (await app.get()).json();
  assert.deepEqual(saved.map((job) => job.id).sort(), jobs.map((job) => job.id).sort());
  assert.equal(new Set(saved.map((job) => job.id)).size, saved.length);
});

test("job search still works and does not filter or change the saved list", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  await app.save("j1");
  await app.save("j2");
  const result = await app.get("/api/jobs?q=REMOTE");
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).map((job) => job.id), ["j1", "j3", "j6", "j8"]);
  assert.deepEqual((await (await app.get()).json()).map((job) => job.id), ["j1", "j2"]);
});

test("a corrupt saved file returns 500, preserves its contents, and leaves search usable", async (t) => {
  t.mock.method(console, "error", () => {}); // These server errors are expected.
  const corrupt = "{broken-json";
  const { start, savedFile } = await fixture(t, ({ savedFile }) => writeFile(savedFile, corrupt));
  const app = await start();
  await assertError(await app.get(), 500);
  await assertError(await app.save("j1"), 500);
  await assertError(await app.remove("j1"), 500);
  assert.equal(await readFile(savedFile, "utf8"), corrupt);
  assert.equal((await app.get("/api/jobs")).status, 200);
});

test("storage errors return JSON errors without crashing the server", async (t) => {
  t.mock.method(console, "error", () => {});
  const { start, directory } = await fixture(t, ({ directory }) =>
    writeFile(join(directory, "not-a-directory"), "unchanged"));
  const app = await start(join(directory, "not-a-directory", "saved.json"));
  await assertError(await app.save("j1"), 500);
  assert.equal(await readFile(join(directory, "not-a-directory"), "utf8"), "unchanged");
  assert.equal((await app.get("/api/jobs")).status, 200);
});

test("the page and script are served and unknown API routes return JSON 404", async (t) => {
  const { start } = await fixture(t);
  const app = await start();
  for (const [path, type] of [["/", /text\/html/], ["/app.js", /(?:text|application)\/javascript/]]) {
    const response = await app.get(path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), type);
    assert.ok((await response.text()).length > 0);
  }
  await assertError(await app.get("/api/not-a-route"), 404);
});
