"use client";

/**
 * THE PDF READER'S SHELF, as the front page sees it. The reader (public/screen/read.html) keeps the
 * PDFs it opens in this browser's IndexedDB, so they open again at once and so "Make a lesson" can
 * hand the very file to the front page. This file is the front page's half: keep the database's
 * names and shapes the same as public/screen/reader-store.js.
 *   database "aria-reader", version 1, store "files", key "id": { id, name, size, blob, page, openedAt }
 *   sessionStorage "aria.reader.handoff": { id, text, mode: "lesson" | "practice", at }
 */
const DB = "aria-reader";
const STORE = "files";
const HANDOFF_KEY = "aria.reader.handoff";
const HANDOFF_MAX_AGE_MS = 10 * 60_000;

export const READER_URL = "/screen/read.html";

type ShelfEntry = { id: string; name: string; size: number; blob: Blob; page?: number; openedAt: number };
export type ShelfItem = { id: string; name: string; page: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** The same id the reader gives a file (reader-store.js idOf). */
export function shelfId(file: File): string {
  const raw = `${file.name}|${file.size}|${file.lastModified ?? 0}`;
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (Math.imul(31, h) + raw.charCodeAt(i)) | 0;
  return `pdf-${(h >>> 0).toString(36)}-${file.size.toString(36)}`;
}

/** Puts a PDF picked on the front page on the shelf; the reader opens it by its id. */
export async function shelvePdf(file: File): Promise<string> {
  const id = shelfId(file);
  const old = await withStore<ShelfEntry | undefined>("readonly", (s) => s.get(id)).catch(() => undefined);
  await withStore("readwrite", (s) => s.put({ id, name: file.name, size: file.size, blob: file, page: old?.page ?? 1, openedAt: Date.now() } satisfies ShelfEntry));
  return id;
}

/** The PDFs on the shelf, newest first (names only). */
export async function shelfItems(): Promise<ShelfItem[]> {
  const all = await withStore<ShelfEntry[]>("readonly", (s) => s.getAll()).catch(() => [] as ShelfEntry[]);
  return all.sort((a, b) => b.openedAt - a.openedAt).map((e) => ({ id: e.id, name: e.name, page: e.page ?? 1 }));
}

export type ReaderHandoff = { file: File; text: string; mode: "lesson" | "practice" };

/**
 * "Make a lesson" / "Practice" pressed in the reader: the file and the request, taken once. Null when
 * there is none, it is old (a reload long after), or the file is no longer on the shelf.
 */
export async function takeReaderHandoff(): Promise<ReaderHandoff | null> {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(HANDOFF_KEY);
    if (raw) sessionStorage.removeItem(HANDOFF_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let note: { id?: unknown; text?: unknown; mode?: unknown; at?: unknown };
  try {
    note = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof note.id !== "string" || typeof note.at !== "number" || Date.now() - note.at > HANDOFF_MAX_AGE_MS) return null;
  const id = note.id;
  const entry = await withStore<ShelfEntry | undefined>("readonly", (s) => s.get(id)).catch(() => undefined);
  if (!entry?.blob) return null;
  return {
    file: new File([entry.blob], entry.name, { type: "application/pdf" }),
    text: typeof note.text === "string" ? note.text.slice(0, 700) : "",
    mode: note.mode === "practice" ? "practice" : "lesson",
  };
}

/** Is there a handoff waiting? A cheap look, so the page can wait for it instead of flashing. */
export function readerHandoffWaiting(): boolean {
  try {
    return Boolean(sessionStorage.getItem(HANDOFF_KEY));
  } catch {
    return false;
  }
}
