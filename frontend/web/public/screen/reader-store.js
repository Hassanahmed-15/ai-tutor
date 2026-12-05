// The PDF reader's shelf: PDFs opened in the reader, kept in this browser (IndexedDB) so they open
// again at once, at the page they were left on, and so "Make a lesson" can hand the very file to the
// front page. Nothing here leaves the computer. The front page reads the same database
// (lib/readerShelf.ts): keep the names and shapes the same in both files.
//   database "aria-reader", version 1, store "files", key "id":
//   { id, name, size, blob, page, openedAt }
const DB = "aria-reader";
const STORE = "files";
const KEEP = 6; // the newest PDFs kept; older ones are dropped

/** The handoff to the front page: sessionStorage, the same tab. lib/readerShelf.ts reads it. */
export const HANDOFF_KEY = "aria.reader.handoff";

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.objectStoreNames.contains(STORE) || req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const out = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(out?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** The same file opened twice is one entry: its name, size and date make the id. */
export function idOf(file) {
  const raw = `${file.name}|${file.size}|${file.lastModified ?? 0}`;
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (Math.imul(31, h) + raw.charCodeAt(i)) | 0;
  return `pdf-${(h >>> 0).toString(36)}-${file.size.toString(36)}`;
}

export async function saveFile(entry) {
  const old = await getFile(entry.id).catch(() => null);
  await run("readwrite", (s) => s.put({ page: old?.page ?? 1, ...entry, openedAt: Date.now() }));
  // Only the newest few stay.
  const all = await listFiles();
  for (const extra of all.slice(KEEP)) await run("readwrite", (s) => s.delete(extra.id));
}

export async function getFile(id) {
  return (await run("readonly", (s) => s.get(id))) ?? null;
}

/** Newest first, without the files themselves. */
export async function listFiles() {
  const all = (await run("readonly", (s) => s.getAll())) ?? [];
  return all.sort((a, b) => b.openedAt - a.openedAt);
}

/** Remembers the page the student is on. */
export async function setPlace(id, page) {
  const entry = await getFile(id);
  if (entry && entry.page !== page) await run("readwrite", (s) => s.put({ ...entry, page }));
}
