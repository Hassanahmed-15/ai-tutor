/**
 * MATHS-SAFE JSON READING for the practice exam's model replies.
 *
 * The model writes LaTeX inside JSON strings and often forgets to double the backslash, so `"\frac{1}{4}"` reaches
 * JSON.parse as a form feed + "rac{1}{4}", `"\times"` as a tab + "imes", and so on. It also sometimes emits raw
 * control bytes in place of a command (seen 2026-11-26: \x03 before "frac", \x12 for ÷, \x13 for ×). Both are
 * repaired here so the paper and the marking show real maths, not red "frac{1}{4}" or a vanished ÷.
 */

// LaTeX commands whose first letter is a JSON escape (\b \f \n \r \t): a single backslash before them is a lost LaTeX
// backslash, not an intended escape. Only whole command names (word boundary after) are touched.
const ESCAPE_CLASH = /(?<!\\)((?:\\\\)*)\\(?=(?:frac|dfrac|tfrac|forall|times|text|textbf|textit|theta|tau|tan|therefore|triangle|to|beta|bar|binom|boxed|bmod|right|rightarrow|rho|rangle|neq|nabla|not|ni)(?![A-Za-z]))/g;

export function escapeLatexInJson(text: string): string {
  return text.replace(ESCAPE_CLASH, "$1\\\\");
}

// Raw control bytes the model has been seen to emit in place of maths symbols.
const SYMBOL_BYTES: Record<string, string> = { "\x12": "÷", "\x13": "×" };

export function repairControlChars(s: string): string {
  if (!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)) return s;
  return s
    // A terminal colour code the model has been seen to write in place of a command ("$\u001b[0m$" for "$\delta_t$",
    // 2026-12-13): nothing to recover, so it goes (and the reply is asked for again, practiceJson).
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/([\x00-\x08\x0b\x0c\x0e-\x1f])([A-Za-z]*)/g, (_, c: string, word: string) => {
      if (SYMBOL_BYTES[c]) return SYMBOL_BYTES[c] + word;
      return word ? `\\${word}` : ""; // a byte standing in for the backslash of a command; a lone byte is dropped
    });
}

/**
 * LaTeX commands a maths question uses. A byte that stood for a command's backslash AND its first letter left "\amma"
 * for \gamma and "\lpha" for \alpha (a TD(0) exercise, 2026-12-13: red "\amma" on the sheet); a command missing its
 * first letter is put back when exactly one known command fits. One that is still a real command ("\eta" from \beta,
 * "\dot" from \cdot) is left alone: it cannot be told apart.
 */
const KNOWN_COMMANDS = new Set(("alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma " +
  "varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega frac dfrac tfrac sqrt times cdot div " +
  "pm mp leq geq neq approx equiv sim propto infty sum prod int oint partial nabla lim log ln exp sin cos tan sec csc cot arcsin arccos arctan " +
  "sinh cosh tanh max min arg argmax argmin sup inf left right leftarrow rightarrow Leftarrow Rightarrow leftrightarrow Leftrightarrow to " +
  "gets mapsto uparrow downarrow cdots ldots dots vdots ddots mathbb mathbf mathrm mathcal mathit text textbf textit operatorname hat bar vec " +
  "dot ddot tilde overline underline overrightarrow binom choose in notin subset subseteq supset supseteq cup cap emptyset forall exists " +
  "neg land lor wedge vee mid parallel perp angle triangle circ bullet star ast oplus otimes prime quad qquad displaystyle boxed underbrace " +
  "overbrace begin end cases matrix pmatrix bmatrix langle rangle lfloor rfloor lceil rceil therefore because degree percent").split(" "));

export function repairLatexCommands(s: string): string {
  if (!s.includes("\\")) return s;
  return s.replace(/\\([A-Za-z]{2,})/g, (whole, word: string) => {
    if (KNOWN_COMMANDS.has(word)) return whole;
    // The longest known command the word starts with keeps its letters after it ("\leftarrow" → fine, "\gammaV" → fine).
    for (let n = word.length - 1; n >= 2; n--) if (KNOWN_COMMANDS.has(word.slice(0, n))) return whole;
    // "\heta" fits theta and Theta: the lower-case one, the usual.
    const fits = [...KNOWN_COMMANDS].filter((c) => c.length === word.length + 1 && c.slice(1) === word);
    const lower = [...new Set(fits.map((c) => c[0].toLowerCase() + c.slice(1)))].filter((c) => KNOWN_COMMANDS.has(c));
    return fits.length === 1 ? `\\${fits[0]}` : lower.length === 1 ? `\\${lower[0]}` : whole;
  });
}

/** True when a parsed reply still carries what the model garbled: control bytes, or a terminal code. */
export function hasGarbledMaths(text: string): boolean {
  return /\\u00(?:0[0-8bcef]|1[0-9a-f])|[\x00-\x08\x0b\x0c\x0e-\x1f]/i.test(text);
}

function walk<T>(x: T): T {
  if (typeof x === "string") return repairLatexCommands(repairControlChars(x)) as T;
  if (Array.isArray(x)) return x.map(walk) as T;
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)])) as T;
  return x;
}

/** JSON.parse for a model reply that may carry LaTeX: throws like JSON.parse when the text is not JSON at all. */
export function parseMathsJson<T>(text: string): T {
  return walk(JSON.parse(escapeLatexInJson(text)) as T);
}
