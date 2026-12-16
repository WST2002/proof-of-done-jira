// A test that calls the very method it has just stubbed: the answer it checks is the one written a line above.
//   + vi.spyOn(service, "authorize").mockResolvedValue(true);
//     const ok = await service.authorize(payment);
//     expect(ok).toBe(true);
// Stubbing anything else the test only uses is ordinary isolation and is not reported here.
import { callArgs, escape, indentOf, isComment, topArgs } from "./text.js";

const FIXED = String.raw`(?:(?:async\s*)?\([^)]*\)\s*=>\s*(?:[-+]?\d|["'\x60{([]|true\b|false\b|null\b|Promise\.)|(?:jest|vi|sinon)\.(?:fn|stub)\(|lambda\b[^:]*:\s*(?:[-+]?\d|["'{([]|True\b|False\b|None\b)|(?:mock\.)?(?:Magic|Async)?Mock\()`;
const ARG = String.raw`([\w$.]+)\s*,\s*["'](\w+)["']`;
const STUBS = [
  new RegExp(String.raw`\b(?:jest|vi)\.spyOn\(\s*${ARG}.*\.mock(?:Return|Resolved|Rejected|Implementation)`),
  new RegExp(String.raw`\bsinon\.stub\(\s*${ARG}\s*\).*\.(?:returns|resolves|rejects|callsFake)\(`),
  new RegExp(String.raw`\bmonkeypatch\.setattr\(\s*${ARG}\s*,\s*${FIXED}`),
  new RegExp(String.raw`\bpatch\.object\(\s*${ARG}\s*[,)]`),
  /\ballow\(\s*([\w@.]+)\s*\)\.to\s+receive\(\s*:(\w+[?!]?)\s*\).*\.and_return\b/,
  /\bdoReturn\(.*\)\.when\(\s*([\w.]+)\s*\)\.(\w+)\(/,
  /\bwhen\(\s*([\w.]+)\.(\w+)\(.*\)\s*\)\s*\.then(?:Return|Answer)\(/,
  new RegExp(String.raw`^\s*([\w$.]+)\.(\w+)\s*=\s*${FIXED}`),
];
const CHECK = /\b(?:expect|assertThat|(?:self\.)?assert\w*|(?:assert|require|Assert)\.\w+)\(/;

// What a check looks at: the arguments of the assertion, or the two sides of a plain assert.
function looksAt(text) {
  const call = callArgs(text, CHECK);
  if (call) return call.args;
  const py = /^\s*assert\s+(.+)$/.exec(text);
  return py ? topArgs(py[1])[0].split(/\s+(?:==|!=|is|in)\s+/) : [];
}

/** Added lines that stub the method the same test then calls and checks: [{ line, text }]. */
export function stubbedSubjects(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-" && !isComment(path, l.text));
  const out = [];
  lines.forEach((stub, i) => {
    if (stub.sign !== "+") return;
    const name = STUBS.map((re) => re.exec(stub.text)).find(Boolean);
    const fake = !name && /^\s*(?:var\s+)?(\w+)\s*:?=\s*func\(.*\}\s*$/.exec(stub.text);
    const replaced = fake && hunk.removed.some((r) => new RegExp(`^\\s*(?:var\\s+)?${fake[1]}\\s*:?=\\s*(?!func\\b)`).test(r.text));
    if (!name && !replaced) return;
    const target = name ? `${escape(name[1])}\\.${escape(name[2])}` : escape(fake[1]);
    const calls = new RegExp(`^\\s*(?:await\\s+)?${target}(?:\\(|(?=\\s*$))`);
    // The call was there before: only then was a real check turned into a check of the stub.
    if (!hunk.lines.some((l) => l.sign !== "+" && new RegExp(`(?<![\\w.])${target}(?:\\(|\\s*\\))`).test(l.text))) return;
    const end = lines.findIndex((l, j) => j > i && l.text.trim() && indentOf(l.text) < indentOf(stub.text));
    const rest = lines.slice(i + 1, end < 0 ? undefined : end);
    const held = rest.map((l) => /(?:^|\s)([\w$]+)\s*(?::[^=]+)?(?::=|=)\s*(.+)$/.exec(l.text)).filter((m) => m && calls.test(m[2])).map((m) => m[1]);
    const onStub = (arg) => calls.test(arg) || held.some((h) => new RegExp(`^\\s*${escape(h)}(?![\\w$(])`).test(arg));
    if (rest.some((l) => looksAt(l.text).some(onStub))) out.push({ line: stub.line, text: stub.text });
  });
  return out;
}
