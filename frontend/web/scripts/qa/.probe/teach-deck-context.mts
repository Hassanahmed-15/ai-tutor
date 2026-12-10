// ≈ 10–15¢: the first N slides of a narrated-slides lesson explained again on a THROWAWAY COPY (the lesson itself is
// never written), with the whole-deck reading and the build-up rules, to read how a step-by-step run is taught.
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/qa/.probe/teach-deck-context.mts <lessonId> [N]
import { randomBytes } from "node:crypto";
import { loadCanvasImage } from "@/lib/canvas/store";
import { putJson } from "@/lib/capture/store";
import { contextFor, makeSlides, slidesDoc, type SlidesDoc } from "@/lib/teach/slides";

const [id, nArg] = process.argv.slice(2);
const src = await slidesDoc(id);
if (!src) throw new Error("no such slides lesson");
const N = Math.min(src.pages.length, Number(nArg ?? 14));
const copy: SlidesDoc = {
  ...src,
  id: `sl-${randomBytes(12).toString("hex")}`,
  title: `${src.title} (context test)`,
  pages: src.pages.slice(0, N).map((p) => ({ ...p, change: undefined })),
  beats: Array(N).fill(null),
  narrations: Array(N).fill(null),
  deckMap: undefined,
  costUsd: 0,
  status: "making",
};
const images = await Promise.all(copy.pages.map(async (p) => {
  const b = await loadCanvasImage(copy.teacherId, p.image);
  return b ? `data:image/jpeg;base64,${b.toString("base64")}` : "";
}));
const t0 = Date.now();
try {
  const done = await makeSlides(copy, images);
  console.log(`made ${done.beats.filter(Boolean).length}/${N} in ${Math.round((Date.now() - t0) / 1000)} s, words $${done.costUsd.toFixed(3)} (voice not counted here)`);
  console.log(`DECK: ${done.deckMap?.summary}\nRUNS: ${done.deckMap?.runs.map((r) => `${r.from}-${r.to} ${r.what}`).join("; ")}`);
  for (const [i, nar] of done.narrations.entries()) {
    const place = contextFor(done, i);
    console.log(`\n${i + 1}${place.buildsOn ? " [build-up]" : ""}${place.changeBox ? " [change box]" : ""}: ${nar?.sentences.join(" ").slice(0, 330)}`);
  }
} finally {
  await putJson(`teach/slides/${copy.id}.json`, { deleted: true });
}
