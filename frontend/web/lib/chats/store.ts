import "server-only";
import { chatsContainer } from "@/lib/db/cosmos";
import { applyPatch, listItemOf, type ChatDoc, type ChatListItem, type ChatPatch } from "./types";

/**
 * Saved chats in Cosmos ("chats", partition /userId; lib/db/cosmos.ts chatsContainer). Every read and write names
 * the student's partition, so one student can never read or change another's chat even with its id.
 */

export async function listChats(userId: string, limit = 60): Promise<ChatListItem[]> {
  const c = await chatsContainer();
  const { resources } = await c.items
    .query<ChatDoc>(
      { query: "SELECT * FROM c WHERE c.userId = @u ORDER BY c.updatedAt DESC OFFSET 0 LIMIT @n", parameters: [{ name: "@u", value: userId }, { name: "@n", value: Math.max(1, Math.min(limit, 200)) }] },
      { partitionKey: userId },
    )
    .fetchAll();
  return resources.map(listItemOf);
}

export async function getChat(userId: string, id: string): Promise<ChatDoc | null> {
  const c = await chatsContainer();
  try {
    const { resource } = await c.item(id, userId).read<ChatDoc>();
    return resource && resource.userId === userId ? strip(resource) : null;
  } catch (e) {
    if ((e as { code?: number }).code === 404) return null;
    throw e;
  }
}

/** The chat of a lecture (a Library replay finds the chat it was planned in). */
export async function chatForLecture(userId: string, lectureId: string): Promise<ChatDoc | null> {
  const c = await chatsContainer();
  const { resources } = await c.items
    .query<ChatDoc>(
      { query: "SELECT TOP 1 * FROM c WHERE c.userId = @u AND c.lectureId = @l ORDER BY c.updatedAt DESC", parameters: [{ name: "@u", value: userId }, { name: "@l", value: lectureId }] },
      { partitionKey: userId },
    )
    .fetchAll();
  return resources[0] ? strip(resources[0]) : null;
}

/**
 * Creates the chat if it is new, then applies the patch. Two writes racing on one chat (the page's queue sends one
 * at a time, but two tabs might not) are settled by Cosmos's etag: the loser re-reads and re-applies.
 */
export async function saveChat(userId: string, id: string, patch: ChatPatch, create?: { title: string; topic: string }): Promise<ChatDoc> {
  const c = await chatsContainer();
  for (let attempt = 0; attempt < 4; attempt++) {
    let current: (ChatDoc & { _etag?: string }) | null = null;
    try {
      const { resource } = await c.item(id, userId).read<ChatDoc & { _etag?: string }>();
      current = resource ?? null;
    } catch (e) {
      if ((e as { code?: number }).code !== 404) throw e;
    }
    const now = new Date().toISOString();
    if (!current) {
      if (!create) throw Object.assign(new Error("Chat not found"), { code: 404 });
      const fresh: ChatDoc = { id, userId, title: create.title || "Lesson", topic: create.topic, items: [], createdAt: now, updatedAt: now };
      const doc = applyPatch(fresh, patch, now);
      try {
        await c.items.create(doc);
        return doc;
      } catch (e) {
        if ((e as { code?: number }).code === 409) continue; // created by the other write: apply on top of it
        throw e;
      }
    }
    const next = applyPatch(strip(current), patch, now);
    try {
      await c.item(id, userId).replace(next, current._etag ? { accessCondition: { type: "IfMatch", condition: current._etag } } : undefined);
      return next;
    } catch (e) {
      if ((e as { code?: number }).code === 412) continue;
      throw e;
    }
  }
  throw new Error("The chat is busy. Please try again.");
}

export async function deleteChat(userId: string, id: string): Promise<boolean> {
  const c = await chatsContainer();
  try {
    await c.item(id, userId).delete();
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 404) return false;
    throw e;
  }
}

/** Cosmos's own fields off. */
function strip<T extends ChatDoc>(doc: T): ChatDoc {
  const { id, userId, title, topic, lectureId, parts, items, createdAt, updatedAt } = doc;
  return { id, userId, title, topic, ...(lectureId ? { lectureId } : {}), ...(parts ? { parts } : {}), items: items ?? [], createdAt, updatedAt };
}
