/**
 * Is the chat planner on (docs/chat-planner.md "Owner decisions")? `NEXT_PUBLIC_CHAT_PLANNER=on` for a build; in
 * development `localStorage["aria.chatPlanner"]` decides ("on" / "off"), so it can be tried without a rebuild.
 * The server route has its own gate (`CHAT_PLANNER=on`): with that off, the chat's first turn fails and says so.
 */
export function chatPlannerOn(): boolean {
  if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
    try {
      const local = window.localStorage.getItem("aria.chatPlanner");
      if (local === "on") return true;
      if (local === "off") return false;
    } catch {
      /* storage blocked: the build's switch decides */
    }
  }
  return process.env.NEXT_PUBLIC_CHAT_PLANNER === "on";
}
