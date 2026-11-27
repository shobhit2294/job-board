import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createSavedJobsStore } from "../lib/saved-jobs.js";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "job-board-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "saved.json");
  return { directory, file, store: createSavedJobsStore(file) };
}

test("a missing file starts with an empty saved list", async (t) => {
  const { file, store } = await fixture(t);
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.remove("j1"), false);
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("saves IDs once, in order, and keeps changes across store instances", async (t) => {
  const { file, store } = await fixture(t);
  assert.equal(await store.add("j2"), true);
  assert.equal(await store.add("j1"), true);
  assert.equal(await store.add("j2"), false);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), ["j2", "j1"]);
  const reopened = createSavedJobsStore(file);
  assert.deepEqual(await reopened.list(), ["j2", "j1"]);
  assert.equal(await reopened.remove("j2"), true);
  assert.equal(await reopened.remove("j2"), false);
  assert.deepEqual(await createSavedJobsStore(file).list(), ["j1"]);
});

test("creates a missing parent directory on first save", async (t) => {
  const { directory } = await fixture(t);
  const file = join(directory, "data", "saved-jobs.json");
  const store = createSavedJobsStore(file);
  await store.add("j1");
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), ["j1"]);
});

test("overlapping mutations retain each accepted change in order", async (t) => {
  const { store } = await fixture(t);
  const results = await Promise.all([
    store.add("j1"), store.add("j2"), store.add("j1"),
    store.remove("j1"), store.add("j3"), store.add("j1")
  ]);
  assert.deepEqual(results, [true, true, false, true, true, true]);
  assert.deepEqual(await store.list(), ["j2", "j3", "j1"]);
});

test("listing waits for an in-progress save", async (t) => {
  const { store } = await fixture(t);
  const saving = store.add("j1");
  assert.deepEqual(await store.list(), ["j1"]);
  await saving;
});

test("corrupt or invalid saved data is preserved and reported", async (t) => {
  const { file, store } = await fixture(t);
  for (const contents of ["broken JSON", "null", "{}", '["j1", 42]', '[" "]']) {
    await writeFile(file, contents);
    await assert.rejects(store.list());
    await assert.rejects(store.add("j2"));
    assert.equal(await readFile(file, "utf8"), contents);
  }
});

test("a failed operation does not block later saves after the file is repaired", async (t) => {
  const { file, store } = await fixture(t);
  await writeFile(file, "broken JSON");
  await assert.rejects(store.add("j1"));
  await writeFile(file, '["j2"]');
  assert.equal(await store.add("j1"), true);
  assert.deepEqual(await store.list(), ["j2", "j1"]);
});

test("duplicate IDs in an existing file are listed once", async (t) => {
  const { file, store } = await fixture(t);
  await writeFile(file, '["j2", "j1", "j2"]');
  assert.deepEqual(await store.list(), ["j2", "j1"]);
});
