// Under 1¢: a narrated-slides lesson's words written again with the current prompt, NOT saved and no voice made —
// to read the lecture's flow before and after a prompt change. Usage:
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/qa/.probe/slide-words-dry.mts <lessonId>
import { loadCanvasImage } from "@/lib/canvas/store";
import { narrateSlide, slidesDoc } from "@/lib/teach/slides";
const id = process.argv[2];
const doc = await slidesDoc(id);
if (!doc) throw new Error("no such slides lesson");
let cost = 0;
const out = await Promise.all(doc.pages.map(async (pg, i) => {
  const jpeg = await loadCanvasImage(doc.teacherId, pg.image);
  if (!jpeg) return `## ${i + 1}: (no picture)`;
  const { narration, costUsd } = await narrateSlide(pg, { title: doc.title, n: i + 1, total: doc.pages.length, prevTitle: doc.narrations[i - 1]?.title, prevText: doc.pages[i - 1]?.text, nextText: doc.pages[i + 1]?.text, fidelity: doc.fidelity, imageDataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
  cost += costUsd;
  return `## ${i + 1}. ${narration.title}  (${narration.regions.length} parts)\nBEFORE: ${doc.narrations[i]?.sentences.join(" ")}\nAFTER:  ${narration.sentences.join(" ")}`;
}));
console.log(`fidelity: ${doc.fidelity}\n\n${out.join("\n\n")}\n\ncost $${cost.toFixed(4)}`);
