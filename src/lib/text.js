// Reading code as text: strings blanked, brackets matched, arguments split. Shared by every tampering rule.

export const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const squash = (s) => s.replace(/\s+/g, "");
export const indentOf = (text) => /^\s*/.exec(text)[0].replace(/\t/g, "    ").length;
/** The string literals in a piece of code, without their quotes. */
export const strings = (text) => [...text.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
export const short = (text) => {
  const t = text.trim();
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
};

// Words inside string literals (a test name, an example) are not code: blank them before matching.
// Regex literals too: a "/" that follows an operator or bracket and is not a comment starts one.
// The rules ask for the same lines again and again (each added line against each removed one): remember recent answers.
const blanked = new Map();
export const withoutStrings = (text) => {
  let out = blanked.get(text);
  if (out === undefined) {
    out = text
      .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""')
      .replace(/(^|[=(,:!&|?{};]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+\/[a-z]*/g, "$1/x/");
    if (blanked.size > 20000) blanked.clear();
    blanked.set(text, out);
  }
  return out;
};

// The same text with everything inside string literals blanked to spaces, so brackets and commas in a string do not count but
// every position stays the same.
const masked = (text) => text.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (s) => s[0] + " ".repeat(s.length - 2) + s[0]);

/** How many brackets a line leaves open (negative when it closes more than it opens), strings not counted. */
export const depthOf = (text) => {
  let depth = 0;
  for (const c of masked(text)) {
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
  }
  return depth;
};

/** The text inside the bracket that opens at `open`, and where it closes; undefined when it does not close in this text. */
export function inside(text, open) {
  const plain = masked(text);
  let depth = 0;
  for (let i = open; i < plain.length; i++) {
    if ("([{".includes(plain[i])) depth++;
    else if (")]}".includes(plain[i]) && --depth === 0) return { body: text.slice(open + 1, i), end: i };
  }
  return undefined;
}

/** Arguments split at the commas between them, not those inside brackets or strings. */
export function topArgs(body) {
  const plain = masked(body);
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < plain.length; i++) {
    if ("([{".includes(plain[i])) depth++;
    else if (")]}".includes(plain[i])) depth--;
    else if (plain[i] === "," && depth === 0) {
      out.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out;
}

/** The arguments of the call that `re` finds (re ends at the open bracket), and the text before and after it. */
export const callArgs = (text, re) => {
  const m = re.exec(text);
  const got = m && inside(text, m.index + m[0].length - 1);
  return got ? { args: topArgs(got.body), before: text.slice(0, m.index), after: text.slice(got.end + 1) } : undefined;
};

// A whole-line comment, in the comment style of the file's language.
export const HASH_COMMENTS = /\.(py|rb|ya?ml|sh|bash|toml|cfg|ini|r)$|(^|\/)(Makefile|Dockerfile)$/i;
export const isComment = (path, text) => (HASH_COMMENTS.test(path) ? /^\s*#(?!\[)/ : /^\s*(?:\/\/|\/\*|\*(?!\/))/).test(text);

// Where a string that spans lines starts: a quote after an operator or bracket, or after a line that ends with one.
const VALUE_NEXT = /(?:[(,=:[{+?|&>\\]|\breturn|\b[a-z]\w*)\s*$/;
const QUOTES = { js: "`", py: '"""', rs: '"', go: "`" };
// A quote after a backslash is part of the text (Rust "a \"b\""), not where it ends.
const quoteCount = (text, quote) => (quote === '"' ? text.replace(/\\./g, "").replace(/'"'/g, "") : text).split(quote).length - 1;
/** Lines (one side of a hunk) inside a template literal or a triple-quoted string that opens and closes within them: text the test
 *  works on, such as the source of a program under test, and not code. */
export function quotedLines(lines, lang) {
  const quote = QUOTES[lang];
  const out = new Set();
  if (!quote) return out;
  for (let i = 0; i < lines.length; i++) {
    const { text } = lines[i];
    if (quoteCount(text, quote) % 2 === 0) continue;
    const at = text.lastIndexOf(quote);
    const head = text.slice(0, at);
    const opens = head.trim() ? VALUE_NEXT.test(head) : /[(,=:[]\s*$/.test(lines.slice(0, i).findLast((l) => l.text.trim())?.text ?? "");
    if (!opens || /^\s*[),;\]}]/.test(text.slice(at + quote.length))) continue;
    const end = lines.findIndex((l, j) => j > i && quoteCount(l.text, quote) % 2 === 1);
    if (end < 0) continue;
    for (let j = i + 1; j < end; j++) out.add(lines[j]);
    i = end;
  }
  return out;
}

/** The lines after line i that are still in the same block: blank, or indented at least `indent`. */
export const blockAfter = (lines, i, indent) => {
  const out = [];
  for (let j = i + 1; j < lines.length && (!lines[j].text.trim() || indentOf(lines[j].text) >= indent); j++) out.push(lines[j]);
  return out;
};
/** The block a line sits in: the nearest line above it with a smaller indent, or what git names after @@. */
export const ownerOf = (lines, i, header) => lines.slice(0, i).reverse().find((x) => x.text.trim() && indentOf(x.text) < indentOf(lines[i].text)) ?? { text: header, sign: " " };
