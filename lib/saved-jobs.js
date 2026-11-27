// One shared saved list for this small, single-server demo.
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

export const defaultSavedFile = new URL("../data/saved-jobs.json", import.meta.url);

export function createSavedJobsStore(file = defaultSavedFile) {
  const filename = file instanceof URL ? fileURLToPath(file) : resolve(file);
  // Serialize read-modify-write operations so overlapping requests cannot lose saves.
  let pending = Promise.resolve();

  async function readIds() {
    let raw;
    try {
      raw = await readFile(filename, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    const ids = JSON.parse(raw);
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error("Saved jobs file must contain an array of job IDs.");
    }
    return [...new Set(ids)];
  }

  async function writeIds(ids) {
    await mkdir(dirname(filename), { recursive: true });
    const temporaryFile = `${filename}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporaryFile, `${JSON.stringify(ids, null, 2)}\n`, { flag: "wx" });
      // Replace only after a complete write, keeping the last valid file on failure.
      await rename(temporaryFile, filename);
    } finally {
      await unlink(temporaryFile).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }

  function update(change) {
    const operation = pending.then(async () => {
      const ids = await readIds();
      const next = change(ids);
      if (next === null) return false;
      await writeIds(next);
      return true;
    });
    // A failed write must not stop later requests from trying again.
    pending = operation.catch(() => {});
    return operation;
  }

  return {
    async list() {
      await pending;
      return readIds();
    },
    add(jobId) {
      return update((ids) => ids.includes(jobId) ? null : [...ids, jobId]);
    },
    remove(jobId) {
      return update((ids) => ids.includes(jobId) ? ids.filter((id) => id !== jobId) : null);
    }
  };
}
