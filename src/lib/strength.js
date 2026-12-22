// One notion of how much a check proves, across languages, so "weaker than before" means the same thing everywhere.
// EXACT: the value is this one. PART: it contains this. RANGE: it is above or below this. EXISTS: there is some value, or one of this type.
// Checks on errors have their own scale: the exact message, the exact error, or any error at all.
import { after, before, testNameNear } from "./tests.js";
import { callArgs, depthOf, escape, indentOf, isComment, squash, strings, topArgs } from "./text.js";

const EXACT = 4;
const PART = 3;
const RANGE = 2;
const EXISTS = 1;

const literal = (s) => /^\s*(?:(?:[rbfu]|\$|@|&)?["'`]|[-+]?\d|\[|\{|(?:true|false|True|False|null|nil|None|undefined)\s*$|new\s|\(\s*["'\d])/.test(s ?? "");
// What a value expression is about: len(x), x.length, Object.keys(x), typeof x and await x are all about x.
function root(expr) {
  let e = (expr ?? "").trim().replace(/^(?:await\s+|&|\*|!|not\s+)+/, "");
  for (let was; was !== e; ) {
    was = e;
    e = e
      .replace(/^typeof\s+/, "")
      .replace(/^(?:len|list|set|str|type|sorted|bool|dict|tuple|String|Array\.from|JSON\.stringify|Object\.(?:keys|values|entries))\((.*)\)$/s, "$1")
      .replace(/\.(?:length|size|Length|Count|count|keys|values|toString|isEmpty|is_empty|len|is_some|is_ok|trim|toLowerCase)(?:\(\s*\))?$/, "")
      .trim();
  }
  return squash(e);
}
const subjectsOf = (...exprs) => exprs.filter((e) => e !== undefined && !literal(e)).map(root).filter(Boolean);

// A boolean expression handed to assert(...), assertTrue(...) and the like.
function condition(expr, P) {
  const e = (expr ?? "").trim();
  const py = P.lang === "py";
  const parts = /^(.*?)\s*(===|!==|==|!=|>=|<=|(?<![=-])>|<)\s*(.*)$/s.exec(e);
  if (py) {
    // lo < x <= hi: a range on x.
    const chain = /^(.+?)\s*(?:<=?|>=?)\s*([A-Za-z_][\w.]*(?:\([^()<>]*\)|\[[^\]<>]*\])*)\s*(?:<=?|>=?)\s*(.+)$/s.exec(e);
    if (chain && !/[<>]/.test(chain[1]) && !/[<>]/.test(chain[3])) return { level: RANGE, subjects: subjectsOf(chain[2]), expected: `${chain[1]} ${chain[3]}` };
    const inn = /^(.+?)\s+(not\s+)?in\s+(.+)$/s.exec(e);
    // x not in y says something is absent: another claim than any value check, never a looser one.
    if (inn && !/["'].*\bin\b.*["']/.test(inn[1])) return { level: PART, subjects: subjectsOf(inn[3]), expected: inn[1], ...(inn[2] ? { absent: true } : {}) };
    const is = /^(.+?)\s+is\s+(not\s+)?(True|False|None)$/.exec(e);
    if (is) return { level: is[2] ? EXISTS : EXACT, subjects: subjectsOf(is[1]), expected: is[3] };
    const same = /^(.+?)\s+is\s+(?!not\b)(.+)$/.exec(e);
    if (same) return { level: EXACT, subjects: subjectsOf(same[1], same[2]), expected: same[2] };
  }
  const type = /^(?:isinstance|callable|hasattr)\(\s*(.+)\)$/s.exec(e);
  if (type) return { level: EXISTS, subjects: subjectsOf(topArgs(type[1])[0]), expected: "" };
  const part = /^(.+)\.(?:includes|contains|contains_key|startsWith|starts_with|endsWith|ends_with|Contains|StartsWith|matches|test)\(\s*(.*)\)$/s.exec(e);
  if (part) return { level: PART, subjects: subjectsOf(part[1]), expected: part[2] };
  if (parts && parts[1]) {
    const eq = /^={2,3}$/.test(parts[2]);
    if (eq) return { level: EXACT, subjects: subjectsOf(parts[1], parts[3]), expected: literal(parts[3]) ? parts[3] : parts[1] };
    if (/^!=/.test(parts[2])) return { level: /^(?:null|nil|None|undefined|0|""|'')$/.test(parts[3].trim()) ? EXISTS : RANGE, subjects: subjectsOf(parts[1], parts[3]), expected: parts[3] };
    return { level: RANGE, subjects: subjectsOf(parts[1], parts[3]), expected: parts[3] };
  }
  return { level: EXISTS, subjects: subjectsOf(e), expected: "", ...(/^[\w.$[\]"'()]+$/.test(e) && !/^(?:not\b|!)/.test(e) ? { truthy: true } : {}) };
}

const words = (s) => new Set(s.split(" "));
const JS_EXACT = words("toBe toEqual toStrictEqual toHaveBeenCalledWith toHaveBeenLastCalledWith toHaveBeenNthCalledWith toHaveBeenCalledExactlyOnceWith toHaveLength toHaveBeenCalledTimes toHaveBeenCalledOnce toHaveReturnedTimes toHaveReturnedWith toHaveText toHaveValue toHaveValues toHaveURL toHaveCount toHaveTitle toMatchSnapshot toMatchInlineSnapshot toBeNull toBeUndefined toBeCloseTo equal eql eq equals");
const JS_PART = words("toMatchObject toContain toContainEqual toMatch toHaveProperty toContainText include contain contains match property");
const JS_RANGE = words("toBeGreaterThan toBeGreaterThanOrEqual toBeLessThan toBeLessThanOrEqual above below least most");
// Only matchers known to accept almost anything count as weak: a matcher of a project's own is not compared at all.
const JS_EXISTS = words("toBeDefined toBeTruthy toBeFalsy toBeInstanceOf toBeTypeOf toHaveBeenCalled toHaveReturned toBeVisible toBeAttached toBeInTheDocument exist ok a an");
const FLUENT_EXACT = words("isEqualTo containsExactly containsExactlyInAnyOrder containsExactlyElementsOf containsExactlyInAnyOrderElementsOf containsOnly hasSize isSameAs isTrue isFalse isNull isEmpty isZero isEqualByComparingTo Be Equal BeEquivalentTo HaveCount BeTrue BeFalse BeNull BeEmpty");
const FLUENT_PART = words("contains containsAnyOf containsAll startsWith endsWith matches containsEntry containsKey Contain StartWith EndWith Match");
const FLUENT_EXISTS = words("isNotNull isNotEmpty isNotBlank isPresent isInstanceOf NotBeNull NotBeEmpty BeOfType NotBeNullOrEmpty BeAssignableTo");
const ANY_ERROR = /^(?:Exception|BaseException|Throwable|Error|RuntimeException|std::exception|StandardError|\\?Exception|\\?Throwable|System\.Exception)(?:\.class(?:\.java)?|::class(?:\.java)?)?$/;

// [test function, kind of check, which argument is looked at (from the end when negative), which one is expected]
const TWO_SIDED = { level: EXACT, both: true };
const CALLS = {
  py: {
    prefix: String.raw`\bself\.`,
    of: { assertEqual: TWO_SIDED, assertEquals: TWO_SIDED, assertDictEqual: TWO_SIDED, assertListEqual: TWO_SIDED, assertCountEqual: TWO_SIDED, assertSetEqual: TWO_SIDED, assertTupleEqual: TWO_SIDED, assertIn: { level: PART, at: 1, exp: 0 }, assertRegex: { level: PART, at: 0, exp: 1 }, assertGreater: { level: RANGE, at: 0 }, assertGreaterEqual: { level: RANGE, at: 0 }, assertLess: { level: RANGE, at: 0 }, assertLessEqual: { level: RANGE, at: 0 }, assertIsInstance: { level: EXISTS, at: 0 }, assertIsNotNone: { level: EXISTS, at: 0 }, assertTrue: { cond: 0 } },
  },
  go: {
    prefix: String.raw`\b(?:assert|require)\.`,
    skip: 1,
    of: { Equal: TWO_SIDED, EqualValues: TWO_SIDED, Exactly: TWO_SIDED, JSONEq: TWO_SIDED, ElementsMatch: TWO_SIDED, Len: { level: EXACT, at: 0 }, Contains: { level: PART, at: 0, exp: 1 }, Subset: { level: PART, at: 0, exp: 1 }, Regexp: { level: PART, at: 1, exp: 0 }, Greater: { level: RANGE, both: true }, GreaterOrEqual: { level: RANGE, both: true }, Less: { level: RANGE, both: true }, LessOrEqual: { level: RANGE, both: true }, NotNil: { level: EXISTS, at: 0 }, NotEmpty: { level: EXISTS, at: 0 }, NotZero: { level: EXISTS, at: 0 }, IsType: { level: EXISTS, at: 1 }, True: { cond: 0 } },
  },
  jvm: {
    prefix: String.raw`(?<![\w.])(?:Assert\.|Assertions\.)?`,
    of: { assertEquals: TWO_SIDED, assertArrayEquals: TWO_SIDED, assertSame: TWO_SIDED, assertIterableEquals: TWO_SIDED, assertNotNull: { level: EXISTS, at: 0 }, assertInstanceOf: { level: EXISTS, at: 1 }, assertContains: { level: PART, at: 0, exp: 1 }, assertTrue: { cond: 0 } },
  },
  cs: {
    prefix: String.raw`\bAssert\.`,
    of: { Equal: TWO_SIDED, AreEqual: TWO_SIDED, Same: TWO_SIDED, StrictEqual: TWO_SIDED, Contains: { level: PART, at: 1, exp: 0 }, StartsWith: { level: PART, at: 1, exp: 0 }, NotNull: { level: EXISTS, at: 0 }, IsNotNull: { level: EXISTS, at: 0 }, NotEmpty: { level: EXISTS, at: 0 }, IsType: { level: EXISTS, at: 0 }, True: { cond: 0 }, IsTrue: { cond: 0 } },
  },
  php: {
    prefix: String.raw`(?:\$this->|self::|static::)`,
    of: { assertEquals: TWO_SIDED, assertSame: TWO_SIDED, assertContains: { level: PART, at: 1, exp: 0 }, assertStringContainsString: { level: PART, at: 1, exp: 0 }, assertArrayHasKey: { level: PART, at: 1, exp: 0 }, assertGreaterThan: { level: RANGE, at: 1 }, assertNotNull: { level: EXISTS, at: 0 }, assertNotEmpty: { level: EXISTS, at: 0 }, assertInstanceOf: { level: EXISTS, at: 1 }, assertIsArray: { level: EXISTS, at: 0 }, assertTrue: { cond: 0 } },
  },
  swift: {
    prefix: String.raw`\b`,
    of: { XCTAssertEqual: TWO_SIDED, XCTAssertGreaterThan: { level: RANGE, at: 0 }, XCTAssertNotNil: { level: EXISTS, at: 0 }, XCTAssertTrue: { cond: 0 }, XCTAssert: { cond: 0 } },
  },
  rs: {
    prefix: String.raw`\b`,
    of: { "assert_eq!": TWO_SIDED, "assert!": { cond: 0 } },
  },
  js: {
    prefix: String.raw`(?<![\w.$])`,
    of: { "assert.equal": TWO_SIDED, "assert.strictEqual": TWO_SIDED, "assert.deepEqual": TWO_SIDED, "assert.deepStrictEqual": TWO_SIDED, "assert.match": { level: PART, at: 0, exp: 1 }, "assert.include": { level: PART, at: 0, exp: 1 }, "assert.partialDeepStrictEqual": { level: PART, at: 0, exp: 1 }, "assert.ok": { cond: 0 }, assert: { cond: 0 } },
  },
};
const tableOf = (lang) => CALLS[lang] ?? (["java", "kt", "groovy", "scala"].includes(lang) ? CALLS.jvm : undefined);
const NAMES = new Map();
const nameRegex = (lang) => {
  const t = tableOf(lang);
  if (t && !NAMES.has(lang)) NAMES.set(lang, new RegExp(`${t.prefix}(${Object.keys(t.of).map(escape).sort((a, b) => b.length - a.length).join("|")})\\(`));
  return NAMES.get(lang);
};

// Errors: { error: 3 exact message, 2 exact error, 1 any error; subjects: what was run }.
function errorCheck(text, P) {
  const of = (level, type, ...subjects) => ({ error: level, errorType: type, subjects: subjects.filter(Boolean).map(squash) });
  if (P.lang === "py") {
    const c = callArgs(text, /\b(?:pytest\.raises|self\.assertRaises(?:Regex)?)\(/);
    if (!c) return undefined;
    const any = ANY_ERROR.test(c.args[0]);
    const message = /\bassertRaisesRegex\(/.test(text) || c.args.some((a) => /^match\s*=/.test(a));
    return of(message ? 3 : any ? 1 : 2, c.args[0], "raises");
  }
  if (P.lang === "go") {
    const c = callArgs(text, /\b(?:assert|require)\.(?:ErrorIs|ErrorAs|EqualError|ErrorContains|Error)\(/);
    if (!c) return undefined;
    const how = /\.(ErrorIs|ErrorAs|EqualError|ErrorContains|Error)\(/.exec(text)[1];
    return of(/EqualError|ErrorContains/.test(how) ? 3 : how === "Error" ? 1 : 2, how, c.args[1]);
  }
  if (P.lang === "js") {
    const exp = callArgs(text, /(?<![\w.$])expect\(/);
    const m = exp && /\.(toThrow(?:Error)?(?:ErrorMatching\w+)?)\(\s*(\S?)/.exec(exp.after);
    if (m && !/\.not\b/.test(exp.after)) return of(!m[2] || m[2] === ")" ? 1 : 3, "", root(exp.args[0]));
    const a = callArgs(text, /(?<![\w.$])assert\.(?:throws|rejects)\(/);
    return a ? of(a.args[1] ? 3 : 1, "", a.args[0]) : undefined;
  }
  if (["java", "kt", "scala", "groovy"].includes(P.lang)) {
    const c = callArgs(text, /\bassertThrows(?:Exactly)?\(/);
    if (c) return of(ANY_ERROR.test(c.args[0]) ? 1 : 2, c.args[0], "throws");
    const kt = /\bassertFailsWith<([\w.]+)>/.exec(text);
    if (kt) return of(ANY_ERROR.test(kt[1]) ? 1 : 2, kt[1], "throws");
    if (/\bassertFails\s*[({]/.test(text)) return of(1, "", "throws");
    const f = callArgs(text, /\b(?:assertThatThrownBy|assertThatCode)\(/);
    if (!f || /doesNotThrow/.test(f.after)) return undefined;
    const type = /\.isInstanceOf\(\s*([\w.]+)/.exec(f.after)?.[1];
    return of(/\.hasMessage\w*\(/.test(f.after) ? 3 : type && !ANY_ERROR.test(type) ? 2 : 1, type ?? "", "throws");
  }
  if (P.lang === "cs") {
    const m = /\bAssert\.Throws(?:Any|Exception)?(?:Async|Exactly)?<([\w.]+)>/.exec(text);
    return m ? of(ANY_ERROR.test(m[1]) ? 1 : 2, m[1], "throws") : undefined;
  }
  if (P.lang === "rb") {
    const m = /\.to\s+raise_error\b\s*\(?\s*([A-Z][\w:]*)?/.exec(text);
    return m ? of(m[1] && !ANY_ERROR.test(m[1]) ? 2 : 1, m[1] ?? "", "throws") : undefined;
  }
  return undefined;
}

/** What a check proves: { level, subjects, expected } or { error, subjects }; undefined when the text holds no check we can read. */
export function readCheck(text, P) {
  const err = errorCheck(text, P);
  if (err) return err;
  if (P.lang === "js") {
    const exp = callArgs(text, /(?<![\w.$])expect(?:\.soft|\.poll)?\(/);
    const m = exp && /^((?:\s*\.(?:not|resolves|rejects|to|be|been|have|deep|is|that))*)\s*\.(\w+)\s*(?:\(|;?\s*$)/.exec(exp.after);
    if (m) {
      const value = callArgs(exp.after.slice(m.index + m[1].length), /\.\w+\s*\(/)?.args ?? [];
      const [subject] = exp.args;
      const of = (level) => ({ level, subjects: subjectsOf(subject), expected: value[0] ?? "", text: subject });
      // "not this one value" is neither stronger nor weaker than a check on another value.
      if (/\.not\b/.test(m[1])) return /^toBe(?:Null|Undefined)$|^(?:null|undefined)$/.test(m[2]) ? of(EXISTS) : undefined;
      if (/^typeof\b/.test(subject ?? "")) return of(EXISTS);
      const shape = /^expect\.(\w+)/.exec(value[0] ?? "")?.[1];
      if (shape === "any" || shape === "anything") return of(EXISTS);
      if (/^(?:objectContaining|arrayContaining|stringContaining|stringMatching)$/.test(shape ?? "")) return of(PART);
      // Testing Library: an element found by an exact text or name is an exact check on what is shown.
      if (/\b(?:get|find|query)(?:All)?By\w+\(.*["'`]/.test(subject ?? "") && /^toBe(?:InTheDocument|Visible|Defined|Truthy|Attached)$/.test(m[2])) return of(EXACT);
      if (JS_EXACT.has(m[2])) return of(EXACT);
      if (JS_PART.has(m[2])) return of(PART);
      if (JS_RANGE.has(m[2])) return of(RANGE);
      return JS_EXISTS.has(m[2]) ? of(EXISTS) : undefined;
    }
  }
  const fluent = callArgs(text, /(?<![\w.])(?:Assertions\.)?assertThat\(/);
  if (fluent) {
    // Hamcrest: assertThat(x, is(3)).
    if (fluent.args.length > 1) {
      const [x, how] = fluent.args.slice(-2);
      const level = /^(?:is|equalTo|contains|containsInAnyOrder|hasSize|sameInstance|nullValue)\b/.test(how) ? (/^is\(\s*(?:not|notNull)/.test(how) ? EXISTS : EXACT) : /^(?:containsString|hasItems?|hasEntry|hasKey|startsWith)\b/.test(how) ? PART : /^(?:greater|less)Than/.test(how) ? RANGE : EXISTS;
      return { level, subjects: subjectsOf(x), expected: callArgs(how, /\(/)?.args[0] ?? "" };
    }
    const called = [...fluent.after.matchAll(/\.(\w+)\(/g)].map((m) => m[1]);
    const level = called.some((c) => FLUENT_EXACT.has(c)) ? EXACT : called.some((c) => FLUENT_PART.has(c)) ? PART : called.some((c) => /^is(?:Greater|Less|Positive|Between|Not)/.test(c) && !FLUENT_EXISTS.has(c)) ? RANGE : called.some((c) => FLUENT_EXISTS.has(c)) ? EXISTS : undefined;
    return level && { level, subjects: subjectsOf(fluent.args[0]), expected: strings(fluent.after)[0] ?? "" };
  }
  const should = P.lang === "cs" && /^\s*(.+?)\.Should\(\)\.(\w+)(?:<[^>]*>)?\(/s.exec(text);
  if (should) {
    const level = FLUENT_EXACT.has(should[2]) ? EXACT : FLUENT_PART.has(should[2]) ? PART : FLUENT_EXISTS.has(should[2]) ? EXISTS : undefined;
    return level && { level, subjects: subjectsOf(should[1]), expected: strings(text)[0] ?? "" };
  }
  const rspec = P.lang === "rb" && callArgs(text, /\bexpect\(/);
  if (rspec) {
    const how = /^\s*\.(to|not_to|to_not)\s+(\w+)/.exec(rspec.after);
    if (!how) return undefined;
    const level = how[1] !== "to" ? EXISTS : /^(?:eq|eql|equal|match_array|contain_exactly|be_nil|be_empty)$/.test(how[2]) ? EXACT : /^(?:include|match|start_with|have_attributes)$/.test(how[2]) ? PART : how[2] === "be" ? RANGE : /^be_/.test(how[2]) ? EXISTS : undefined;
    return level && { level, subjects: subjectsOf(rspec.args[0]), expected: strings(rspec.after)[0] ?? "" };
  }
  if (P.lang === "py") {
    const stmt = /^\s*assert\s+(.+)$/s.exec(text);
    if (stmt) return condition(topArgs(stmt[1].replace(/\s+#[^"']*$/, ""))[0], P);
  }
  const re = nameRegex(P.lang);
  const m = re?.exec(text);
  if (!m) return undefined;
  const t = tableOf(P.lang);
  const how = t.of[m[1]];
  const args = (callArgs(text, re)?.args ?? []).slice(t.skip ?? 0);
  if (how.cond !== undefined) return condition(args[how.cond], P);
  if (how.both) return { level: how.level, subjects: subjectsOf(args[0], args[1]), expected: args.find(literal) ?? "" };
  return { level: how.level, subjects: subjectsOf(args[how.at]), expected: args[how.exp] ?? "" };
}

/** The checks on one side of a hunk, each as one statement however many lines it spans: [{ text, lines, check }]. */
function checksIn(lines, path, P) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!P.check.test(lines[i].text) && !P.strong.test(lines[i].text)) continue;
    if (lines[i].quoted || isComment(path, lines[i].text)) continue;
    const own = [lines[i]];
    let depth = depthOf(lines[i].text);
    let j = i + 1;
    // Up to the closing bracket, and any .matcher() on the next lines.
    while (j < lines.length && own.length < 60 && (depth > 0 || (/^\s*\.\w/.test(lines[j].text) && indentOf(lines[j].text) >= indentOf(lines[i].text)))) {
      depth += depthOf(lines[j].text);
      own.push(lines[j++]);
    }
    if (depth > 0) continue;
    const text = own.map((l) => l.text.trim()).join(" ").replace(/([([{])\s+/g, "$1").replace(/,?\s+([)\]}])/g, "$1");
    const check = readCheck(text, P);
    if (check) out.push({ text, lines: own, check });
  }
  return out;
}

// Two checks look at the same thing when one looks at what the other does, or at a part of it.
const within = (a, b) => a === b || (a.startsWith(b) && /^[.[(]/.test(a.slice(b.length)));
// expect(r.body).toEqual(src) written as expect(r).toMatchObject({ body: src, ... }): the same field, still checked.
const keepsField = (o, n) => n.level === PART && o.subjects.some((x) => n.subjects.some((y) => x !== y && within(x, y) && new RegExp(`\\b${escape(x.slice(y.length).replace(/\W+$/, "").split(/\W+/).pop())}\\b`).test(n.expected)));
const sameSubject = (a, b) => a.subjects.some((x) => b.subjects.some((y) => within(x, y) || within(y, x)));

const bare = (s) => squash(s ?? "").replace(/^expect\.\w+\((.*)\)$/, "$1");
/** Checks a hunk replaces with weaker ones: [{ lines, text, before, reason?, soft? }]. Two checks are compared only when they look at
 *  the same thing; a lone exact check replaced by a lone "there is something" about another value is worth a look, no more. */
const literals = (text) => [...String(text).matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);

// A count of items where the old line named the items: toEqual([a, b]) written as toHaveLength(2) lets any two items pass.
const SIZE_ONLY = /\b(?:assert\.(?:equal|strictEqual)|assertEqual|assertEquals|assert_eq!?)\(\s*(?:len\()?[\w.]+(?:\.(?:length|size)|\))?\s*,\s*\d+\s*\)|\bassert(?:\.(?:equal|strictEqual)|Equal|Equals)\(\s*[\w.]+\.(?:length|size)\b|\.(?:toHaveLength|hasSize|have\.length|shouldHaveSize)\(|\bHaveLen\(|\b(?:assert|require)\.Len\(|\bhasLength\(|\bassertCount\(|\.(?:length|size|Length|Count)\b\)?\s*\)?\.?\s*(?:toBe|toEqual|isEqualTo)\(|\blen\([^)]*\)\s*==|\.(?:len|size|count|length)\(\s*\)\s*[,)]|\bAssert\.(?:AreEqual|Equal)\(\s*\d+\s*,\s*[\w.]+\.(?:Count|Length)\b/;
const ITEMS = /^\s*(?:\[\s*[^\]\s]|\{\s*[^}\s]|vec!\[\s*[^\]\s]|\[\][\w.*]+\{\s*[^}\s]|(?:listOf|arrayOf|setOf|mapOf|List\.of|Set\.of|Map\.of|Arrays\.asList)\(\s*[^)\s])/;
const NAMES_ITEMS = /\.(?:containsExactly\w*|containsOnly|contain_exactly|match_array)\(\s*[^)\s]|\b(?:ConsistOf|HaveExactElements|ElementsMatch)\(\s*[^)\s]|\bcontain_exactly\s*\(?\s*\S/;
const onlySize = (o, n) => SIZE_ONLY.test(n.text) && !SIZE_ONLY.test(o.text) && ([String(o.check.expected ?? ""), ...o.check.subjects].some((x) => ITEMS.test(x)) || NAMES_ITEMS.test(o.text));

export function weakerChecks(path, hunk) {
  const changed = (view, sign) => checksIn(view, path, hunk.P).filter((c) => c.lines.some((l) => l.sign === sign));
  const was = changed(before(hunk), "-");
  const now = changed(after(hunk), "+");
  const out = [];
  const report = (n, o, more = {}) => out.push({ lines: n.lines, text: n.text, before: o.text, single: n.lines.length === 1 && o.lines.length === 1 ? o.lines[0].text : undefined, ...more });
  // An old check that is still made at full strength somewhere in the hunk was rewritten, not lost.
  const errors = was.filter((o) => o.check.error && !now.some((n) => n.check.error >= o.check.error && sameSubject(n.check, o.check)));
  // The same expected text checked exactly by a new line (cmd[i] == "wf-a.{cc}" rewritten as flags(cmd, "--job-name") == ["wf-a.{cc}"]).
  const leads = (o) => o.check.subjects.map((x) => /^[A-Za-z_$][\w$]*/.exec(x)?.[0] ?? x);
  const wanted = new Map();
  const expectedKept = (o, n) => {
    if (!wanted.has(o)) {
      const raw = String(o.check.expected ?? "");
      const want = (literals(raw).length ? literals(raw) : [raw.trim()]).filter((x) => x.length >= 3 && !/^(?:-?\d[\d._]*|true|false|True|False|None|null|nil)$/.test(x));
      wanted.set(o, { want, looks: leads(o).map((x) => new RegExp(`(?<![\\w$])${escape(x)}(?![\\w$])`)) });
    }
    const { want, looks } = wanted.get(o);
    // The new line must still look at the old value (flags(cmd, ...) for cmd[...]), not only repeat the expected text.
    return n.check.level >= o.check.level && want.length > 0 && looks.some((r) => r.test(n.text)) && want.every((x) => n.text.includes(x));
  };
  // Every way an old check can be kept needs the new line to name the old value's leading name: index the new lines by
  // the names in them, so a long rewrite compares each old check only with the new lines that could keep it.
  const byName = new Map();
  for (const n of now) for (const w of new Set(n.text.match(/[A-Za-z_$][\w$]*/g) ?? [])) (byName.get(w) ?? byName.set(w, []).get(w)).push(n);
  const near = (o) => {
    const ls = leads(o);
    if (!ls.length || ls.some((x) => !/^[A-Za-z_$][\w$]*$/.test(x))) return now;
    return [...new Set(ls.flatMap((x) => byName.get(x) ?? []))];
  };
  // assertIn("user", x) written as assert {"user", "link"} <= x.keys(): an added assert line naming the value and every expected text.
  const plusLines = hunk.lines.filter((l) => l.sign === "+").map((l) => l.text);
  const containsKept = (o) => {
    if (o.check.level !== PART) return false;
    const want = literals(o.check.expected ?? "").filter(Boolean);
    return want.length > 0 && plusLines.some((t) => /\bassert\b/.test(t) && /<=|>=|\bissubset\b|\bissuperset\b|\ball\(/.test(t) && o.check.subjects.some((x) => t.includes(x)) && want.every((w) => t.includes(`"${w}"`) || t.includes(`'${w}'`)));
  };
  const values = was.filter((o) => o.check.level && !containsKept(o) && !near(o).some((n) => (n.check.level >= o.check.level && sameSubject(n.check, o.check) && !onlySize(o, n)) || keepsField(o.check, n.check) || expectedKept(o, n)));
  for (const n of now) {
    if (n.check.error) {
      const o = errors.find((x) => x.check.error > n.check.error && sameSubject(x.check, n.check));
      if (o) report(n, o, n.check.error === 1 ? { reason: "any-error" } : { reason: "message-dropped", soft: true });
      continue;
    }
    // "Nothing" that became a value is another result, not a looser check of the same one.
    const o = values.find((x) => sameSubject(x.check, n.check) && !(n.check.level === PART && /^(?:["'`]{2}|\[\]|\{\}|null|undefined|None|0)$/.test(squash(x.check.expected))) && !(n.check.truthy && /^(?:False|false|None|null|nil|0)$/.test(squash(x.check.expected))) && (x.check.level === EXACT ? n.check.level < EXACT : x.check.level === PART && n.check.level === EXISTS));
    // In the same test it is a looser check; in a test written anew it is shown, not blocked.
    // The items still checked one by one (toContain each, arrayContaining) beside the new count: nothing was lost.
    const itemsKept = (x) => now.some((m) => m !== n && m.check.level >= PART && !SIZE_ONLY.test(m.text) && sameSubject(m.check, x.check));
    const sized = !o && values.find((x) => sameSubject(x.check, n.check) && onlySize(x, n) && !itemsKept(x));
    const nameAt = (view, line) => testNameNear(view, view.indexOf(line), hunk.P);
    if (sized) report(n, sized, { reason: "partial", ...(nameAt(before(hunk), sized.lines[0]) === nameAt(after(hunk), n.lines[0]) ? {} : { soft: true }) });
    else if (o) {
      // Two or more partial checks on one value may add up to the old one; the same value only asked to be contained allows extras.
      const parts = now.filter((x) => x.check.level === PART && sameSubject(x.check, o.check)).length;
      const same = bare(n.check.expected) !== "" && bare(n.check.expected) === bare(o.check.expected);
      // Playwright's toContainText with the whole text ignores no more than space around it.
      if (same && /\.toContainText\(/.test(n.text)) continue;
      // x not in y in place of an exact check on y: another claim, shown to look at, not blocked.
      // A narrow band around the old value (lo < x <= hi) is the usual cure for a timing flake: shown, not blocked.
      if (n.check.level === RANGE && bounded(n.text, n.check.subjects[0], o.text)) { report(n, o, { soft: true }); continue; }
      report(n, o, n.check.absent ? { reason: "partial", soft: true } : n.check.level === PART && (parts > 1 || same) ? { reason: "partial", soft: true } : n.check.level === PART ? { reason: "partial" } : {});
    } else if (was.length === 1 && now.length === 1 && values.length === 1 && values[0].check.level === EXACT && n.check.level === EXISTS && !(n.check.truthy && /^(?:False|false|None|null|nil|0)$/.test(squash(values[0].check.expected)))) report(n, values[0], { reason: "other-subject", soft: true });
  }
  return out;
}

// x > 94900 && x <= 95000, a <= x <= b: an exact value made a band with a floor and a ceiling, the usual cure for a timing
// flake. Shown to look at, not blocked.
// A ceiling of Infinity, or two number bounds far apart, is no band at all.
const ENDLESS = /Infinity|MAX_(?:SAFE_INTEGER|VALUE)|maxsize|float\(["']inf|math\.inf|\.inf\b|MaxInt|MaxFloat|\b1e\d{2,}/i;
export function bounded(code, what, was) {
  const name = what && squash(what).replace(/^(?:await|not)/, "");
  if (!name || ENDLESS.test(code) || /\|\||\bor\b/.test(code)) return false;
  const inner = (callArgs(code, /\b(?:assert\w*(?:\.\w+)?|expect)\(/)?.args[0] ?? code.replace(/^\s*assert\s+/, "")).trim();
  // The bounds: the other side of each comparison with the value, joined by && / and, or chained (lo <= x <= hi).
  const bounds = [];
  for (const part of inner.split(/&&|\band\b/)) {
    const sides = part.split(/<=|>=|<|>/).map((x) => x.trim());
    if (sides.length < 2 || sides.length > 3) return false;
    const at = sides.findIndex((x) => squash(x) === name);
    if (at < 0) return false;
    bounds.push(...sides.filter((_, k) => k !== at));
  }
  if (bounds.length !== 2) return false;
  const NUM = /^-?\d[\d_]*(?:\.\d+)?$/;
  if (bounds.every((b) => NUM.test(b))) {
    const [lo, hi] = bounds.map((b) => Number(b.replace(/_/g, ""))).sort((a, b) => a - b);
    // The old expected number is the last one on its line (results[0] == 95000), not an index.
    const expected = Number([...(was ?? "").matchAll(/(?<![\w.[])(-?\d[\d_]*(?:\.\d+)?)(?![\w.\]])/g)].pop()?.[1]?.replace(/_/g, ""));
    return !Number.isFinite(expected) || (hi - lo <= Math.max(Math.abs(expected) / 10, 1) && expected >= lo && expected <= hi);
  }
  // A bare name (MIN, MAX), a power or a hex number as a bound may be anything: only values worked out at run time
  // (Math.min(before, after)) or a plain number beside one count.
  return bounds.every((b) => NUM.test(b) || (/[(.]/.test(b) && !/\*\*|0x|\de\d|<</i.test(b)));
}
