import { notFound } from "next/navigation";
import { canvasLabOpen } from "../api/canvas-lecture/access";

export const dynamic = "force-dynamic";

/** A development tool, like the canvas lab: in production it does not exist (unless CANVAS_LAB=1). */
export default function VisualTemplatesLabLayout({ children }: { children: React.ReactNode }) {
  if (!canvasLabOpen()) notFound();
  return children;
}
