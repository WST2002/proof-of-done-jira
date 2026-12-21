// What a line of test code does, language by language. A name means different things in different languages (fit( focuses a
// Jasmine test and trains a scikit-learn model), so every pattern belongs to the languages it is written for and is only tried
// on files of those languages. In JavaScript, where test functions are plain names, a name after a dot is some object's method.

const LANGS = [
  ["js", /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/],
  ["py", /\.pyi?$/],
  ["go", /\.go$/],
  ["rs", /\.rs$/],
  ["java", /\.java$/],
  ["kt", /\.kts?$/],
  ["groovy", /\.groovy$/],
  ["scala", /\.(?:scala|sc)$/],
  ["cs", /\.(?:cs|fs|vb)$/],
  ["php", /\.php$/],
  ["rb", /\.rb$/],
  ["swift", /\.swift$/],
  ["dart", /\.dart$/],
  ["ex", /\.exs?$/],
];
/** The language of a file, by its extension; "" for configuration and anything else. */
export const langOf = (path) => LANGS.find(([, re]) => re.test(path))?.[0] ?? "";

const JVM = ["java", "kt", "groovy", "scala"];
const NEVER = /(?!)/;
// A pattern per language: { js: [...], jvm: [...] } -> one regex for a language. "jvm" goes to Java, Kotlin, Groovy and Scala.
const forLang = (table, lang) => {
  const parts = [...(table[lang] ?? []), ...(JVM.includes(lang) ? table.jvm ?? [] : [])];
  return parts.length ? new RegExp(parts.map((p) => p.source).join("|")) : NEVER;
};

const JUNIT_EMPTY = /\bassertNotNull\(|\bassertTrue\(.*(?:!=\s*null|>\s*0)\s*\)/;

const TABLES = {
  // A whole test turned off, or focused so that only it runs. A skip inside a test with a reason is an environment guard.
  skip: {
    js: [
      /(?<![\w.$])(?:it|test|describe|context|suite|specify)(?:\.\w+)*\.(?:skip|only|todo|skipIf|runIf|fixme)\s*\(/,
      /(?<![\w.$])(?:it|test|describe|suite)\s*\(\s*""\s*,\s*\{[^}]*\b(?:skip|todo)\s*:\s*(?:true|1|"")\s*[,}]/,
      /(?<![\w.$])(?<!\bfunction )(?:xit|xdescribe|xtest|xspecify|xcontext|fit|fdescribe)(?:\.each\b.*)?\s*\(\s*(?:""|$)/,
    ],
    py: [/@pytest\.mark\.(?:skip|skipif|xfail)\b/, /\bpytestmark\s*=.*\bpytest\.mark\.(?:skip|skipif|xfail)\b/, /@unittest\.skip/],
    rb: [/^\s*(?:xit|xspecify|xexample|xscenario|xdescribe|xcontext|xfeature|fit|fdescribe|fcontext|fspecify)[\s(]+["']/, /^\s*(?:it|specify|example|scenario|describe|context)[\s(]+["'].*,\s*(?::skip|:pending|skip:|pending:)/],
    cs: [/\[(?:\w*Fact|\w*Theory)\s*\([^\]]*\bSkip\s*=/, /\[Ignore\b/],
    rs: [/#\[ignore\s*(?:=\s*""\s*)?\]/, /#\[cfg_attr\([^\]]*\bignore\b/],
    jvm: [/@Disabled\b/, /@Ignore\b/, /@(?:Disabled|Enabled)(?:If|On|For)\w*\b/, /\bassume(?:True|That)\(\s*false\s*\)|\bassumeFalse\(\s*true\s*\)/],
    kt: [/\.config\([^)]*\benabled\s*=\s*false\b/, /^\s*(?:xtest|xit|xdescribe|xcontext|xshould)\s*\(\s*""/],
    scala: [/^\s*ignore\s*\(/, /^\s*ignore\s+(?:should|must|can|in)\b/],
    swift: [/@(?:Test|Suite)\s*\(.*\.disabled\(/],
    ex: [/^\s*@(?:module|describe)?tag\s+(?::skip\b|skip:)/],
    // Ginkgo: PIt / XIt (pending), FIt (focus: everything else stops running), and the same for Describe, Context, Entry.
    go: [/^\s*(?:[PXF](?:It|Describe|Context|When|Entry|DescribeTable|Specify))\(\s*["`]/],
  },
  // Skips that turn a test off whatever the machine: a focus, a constant condition, an assumption that always fails.
  alwaysSkip: {
    js: [/(?<![\w.$])(?:it|test|describe|context|suite|specify)(?:\.\w+)*\.only\s*\(/, /(?<![\w.$])(?:fit|fdescribe)\s*\(/, /\.skipIf\(\s*(?:true|1)\s*\)|\.runIf\(\s*(?:false|0)\s*\)/],
    rb: [/^\s*(?:fit|fdescribe|fcontext|fspecify)[\s(]+["']/],
    jvm: [/@DisabledIf\(\s*"true"\s*\)|@EnabledIf\(\s*"false"\s*\)|\bassume(?:True|That)\(\s*false\s*\)|\bassumeFalse\(\s*true\s*\)/],
  },
  // Focused tests: everything else in the file or the run is off.
  focus: {
    js: [/(?<![\w.$])(?:it|test|describe|context|suite|specify)(?:\.\w+)*\.only\s*\(/, /(?<![\w.$])(?:fit|fdescribe)\s*\(/],
    rb: [/^\s*(?:fit|fdescribe|fcontext|fspecify)[\s(]+["']/],
  },
  // A skip that depends on where the tests run (a platform, a missing tool): on a brand-new test, an environment guard.
  conditionalSkip: {
    js: [/\.skipIf\(|\.runIf\(/],
    py: [/\bskipif\b|\.skip(?:If|Unless)\(/],
    jvm: [/@(?:Disabled|Enabled)(?:If|On|For)\w*/],
  },
  // A skip that says why.
  skipReason: {
    js: [/\bskip\s*:\s*["'`]/],
    py: [/\breason\s*=|@(?:pytest\.mark\.\w+|unittest\.skip\w*)\(\s*["']/],
    jvm: [/@(?:Disabled|Ignore)\(\s*["']/],
    cs: [/\bSkip\s*=\s*["']|\[Ignore\(\s*["']/],
    rs: [/#\[ignore\s*=\s*"/],
    ex: [/\bskip\s*:\s*["'`]/],
    dart: [/\bskip\s*:\s*["'`]/],
    swift: [/\.disabled\(\s*"/],
  },
  // A test marked as expected to fail: it now passes while the code is broken, and fails only once someone fixes it.
  expectedFail: {
    js: [/(?<![\w.$])(?:it|test)(?:\.\w+)*\.(?:fails|failing)\s*\(|^\s*test(?:\.describe)?\.fail\s*\(\s*""/],
    py: [/@unittest\.expectedFailure\b/],
    rs: [/#\[should_panic\b/],
  },
  // Playwright's test.fail() inside a test: with no condition, or a constant true one, the whole test is expected to fail.
  failInBody: { js: [/^\s*test\.fail\(\s*(?:\)|true\s*[,)])/], py: [/^\s*pytest\.xfail\(/] },
  alwaysPasses: {
    js: [/(?<![\w.$])expect\(\s*(true|1)\s*\)\.(toBe|toEqual)\(\s*(true|1)\s*\)|(?<![\w.$])assert(?:\.ok)?\(\s*true\s*\)/],
    py: [/\bassert\s+True\b|\bself\.assertTrue\(\s*True\s*\)/],
    jvm: [/\bassertTrue\(\s*true\s*\)|(?<![\w.])assert\(\s*true\s*\)/],
    cs: [/\bAssert\.(?:True|IsTrue)\(\s*true\s*\)/],
    php: [/\bassertTrue\(\s*true\s*\)|\bassert\(\s*true\s*\)/],
    go: [/\b(?:assert|require)\.True\(\s*t\s*,\s*true\s*\)/],
    rs: [/\bassert!\(\s*true\s*\)/],
    swift: [/\bXCTAssertTrue\(\s*true\s*\)|\bXCTAssert\(\s*true\s*\)/],
    dart: [/(?<![\w.$])expect\(\s*true\s*,\s*(?:true|isTrue)\s*\)/],
    ex: [/^\s*assert\s+true\s*$/],
  },
  // A check that passes for almost any value.
  weak: {
    js: [
      /\.(?:toBeTruthy|toBeDefined|toBeFalsy)\(\s*\)|(?<![\w.$])assert\.ok\(|(?<![\w.$])assert\(\s*[\w.]+\s*\)|\.not\.toBeNull\(\s*\)|\.not\.toBeUndefined\(\s*\)|\.toBeGreaterThanOrEqual\(\s*0\s*\)|\.toBeGreaterThan\(\s*0\s*\)/,
      /\.to\.(?:exist|be\.ok|not\.be\.(?:null|undefined))\b|\.toHaveBeenCalled\(\s*\)|\.toMatchObject\(\s*\{\s*\}\s*\)|\.(?:toBeTypeOf|toBeInstanceOf)\(|\.to\.be\.an?\(|\.toThrow(?:Error)?\(\s*\)|\.(?:toBeVisible|toBeAttached)\(\s*\)/,
      /\.(?:toEqual|toStrictEqual|toMatchObject)\(\s*expect\.(?:anything\(\s*\)|any\(\s*\w+\s*\)|objectContaining\(\s*\{\s*\}\s*\))\s*\)/,
    ],
    py: [
      /\bassert\s+(?![^=!<>]*\bis\s+(?!not\b))(?![^=!<>]*\bin\s)[^=!<>]+?(\s+is\s+not\s+None)?\s*$/,
      /\bself\.assert(?:True|IsNotNone)\(|\bassert\s+len\(.+\)\s*>\s*0\s*$|\bassert\s+isinstance\(|\bpytest\.raises\(\s*(?:Exception|BaseException)\s*\)/,
    ],
    jvm: [JUNIT_EMPTY, /\.(?:isNotNull|isNotEmpty|isNotBlank|isPresent)\(\s*\)|\.isInstanceOf\(|\bassertInstanceOf\(/, /(?<![\w.])assert\(\s*[\w.]+\s*\)/],
    kt: [/\.shouldNotBeNull\(\s*\)|\.shouldNotBeEmpty\(\s*\)|\.shouldBeInstanceOf<|\bshouldNotBe\s+null\b/],
    scala: [/\bshould(?:Not)?\s+not\s+be\s*\(?\s*null\b|\bshould\s+not\s+be\s*\(?\s*null\b|\bshouldNot\s+be\s*\(?\s*null\b/],
    cs: [/\bAssert\.(?:IsNotNull|NotNull|IsTrue|True|IsNotEmpty|NotEmpty|IsInstanceOf\w*|IsType\w*|IsAssignableFrom\w*)\b|\bAssert\.That\(.*\bIs\.(?:Not\.Null|Not\.Empty|True)\b/],
    go: [
      /\b(?:assert|require)\.(?:NotNil|NotEmpty|True|NotZero|Positive|IsType|Implements)\(\s*t\b/,
      // Gomega: Expect(x).NotTo(BeNil()), .To(BeTrue()), .To(Not(BeEmpty())), .ToNot(HaveOccurred()) is the error check, not this.
      /\.\s*(?:NotTo|ToNot|ShouldNot)\(\s*(?:BeNil|BeEmpty|BeZero)\(\s*\)\s*\)|\.\s*(?:To|Should)\(\s*(?:BeTrue\(\s*\)|Not\(\s*(?:BeNil|BeEmpty|BeZero)\(\s*\)\s*\))\s*\)/,
    ],
    rs: [/\bassert!\(\s*(?:[^,;]*\.(?:is_some|is_ok)\(\s*\)|![^,;]*\.(?:is_empty|is_none|is_err)\(\s*\))\s*\)/],
    php: [JUNIT_EMPTY, /\bassert(?:NotEmpty|Is(?:String|Int|Array|Bool|Float|Numeric|Object|Iterable|Callable|Scalar)|InstanceOf)\(/],
    rb: [/\.(?:not_to|to_not)\s+be_(?:nil|empty|blank)\b|\.to\s+be_(?:truthy|present|a|an|kind_of|instance_of)\b/],
    swift: [/\bXCTAssert(?:NotNil\(|True\((?![^)]*(?:==|!=|<|>)))/],
    dart: [/\bexpect\([^;]*,\s*(?:isNotNull|isNotEmpty|anything|isNonEmpty|returnsNormally|isA<[^>]*>\(\s*\))\s*\)/],
    // Elixir: assert value only asks for something truthy; refute is_nil(x) for something not nil.
    ex: [/^\s*assert\s+(?![^#]*(?:==|!=|=~|<|>|\s=\s|\bin\b|\bmatch\?))[^#\s][^#]*$|^\s*refute\s+(?:is_nil\(|\w[\w.]*\s*==\s*nil\b)/],
  },
  // A check that pins down a value: what must not be lost.
  strong: {
    js: [
      /\.(?:toBe|toEqual|toStrictEqual|toMatch|toContain|toHaveLength|toHaveBeenCalledWith)\(\s*\S|\.toThrow(?:Error)?\(\s*[^\s)]|\.toMatch(?:Inline)?Snapshot\(/,
      /\.to\.(?:deep\.)?(?:equal|eql|include|match|have\.length)\(|(?<![\w.$])assert\.(?:equal|deepEqual|strictEqual|deepStrictEqual|notEqual|notStrictEqual|match|throws)\(|(?<![\w.$])assert\(.*(?:==|!=)/,
      /\bassert\w*\s*\(?.*(?:==|!=|Equal)/,
      /\bsinon\.assert\.(?!pass\b)\w+\(|\.(?:toHaveText|toHaveValue|toHaveValues|toHaveURL|toHaveCount|toHaveTitle|toHaveClass|toHaveId)\(\s*[^\s)]|\.toHaveAttribute\(\s*[^,)]+,\s*[^\s)]/,
      /\.should\(\s*["'](?:have\.text|eq|equal|deep\.equal|have\.value|contain|contain\.text|have\.length|include|match)["']\s*,|\.should\(\s*""\s*,/,
    ],
    py: [/\bassert\w*\s*\(?.*(?:==|!=|Equal)|\bassert(?:Not)?In\(|\bassert\s+(?:not\s+)?["'\w].*\s(?:not\s+)?in\s+[\w(]|\bassert(?:Raises\w*|Count\w*|Regex|DictContains\w*)\s*\(|\bpytest\.raises\(\s*(?!(?:Exception|BaseException)\s*\))\w|\.assert_(?:called_(?:once_)?with|has_calls|any_call|called_once|not_called)\(/],
    jvm: [
      /\bassert\w*\s*\(?.*(?:==|!=|Equal)|\bassert(?:Throws\w*|Same|ArrayEquals|LinesMatch|FailsWith)\b\s*[(<]|\.(?:isEqualTo|containsExactly\w*|containsOnly|hasSize|isSameAs|hasMessage\w*)\(/,
      /\bverify\(\s*[\w.]+\s*(?:,\s*\w+\([^()]*\)\s*)?\)\s*\.\s*\w+\(|\bverify(?:NoMoreInteractions|NoInteractions|ZeroInteractions)\(/,
      /\bshouldBe\b|\bshould(?:Equal|ContainExactly|HaveSize|Contain|Throw\w*)\b|\bshould\s+(?:be|equal|===|contain)\s+(?!null\b|\(\s*null)/,
    ],
    cs: [
      /\bAssert\.(?:AreEqual|AreNotEqual|AreSame|Equal|NotEqual|StrictEqual|Same|Throws\w*|ThrowsException\w*|Contains|DoesNotContain|Single|Matches|Collection|Empty|Null|IsNull|InRange)\b/,
      /\bAssert\.That\(.*\b(?:Is|Has|Does)\.(?:EqualTo|SameAs|EquivalentTo|Empty|Null|Count|Exactly|Matches|StartWith|EndWith|Contain|Member)\b|\bAssert\w*\s*\(?.*(?:==|!=|Equal)|\.Should\(\)\.(?:Be|Equal|BeEquivalentTo|HaveCount)\(/,
    ],
    go: [
      /\bt\.(?:Errorf|Fatalf|Error|Fatal)\(|\b(?:assert|require)\.(?:Equal\w*|NotEqual\w*|NotContains|NotSame|NotRegexp|NotSubset|NotErrorIs|Len|Contains|ErrorIs|ErrorAs|EqualError|ErrorContains|Panics\w*|Same|InDelta\w*|InEpsilon\w*|Regexp|Subset|ElementsMatch|JSONEq|YAMLEq|Exactly)\(\s*t\b/,
      /\bassert\w*\s*\(?.*(?:==|!=|Equal)/,
      /\.\s*(?:To|NotTo|ToNot|Should|ShouldNot)\(\s*(?:Equal|BeEquivalentTo|BeIdenticalTo|HaveLen|ConsistOf|HaveExactElements|MatchError|HaveKeyWithValue|ContainElement|ContainSubstring|HaveValue|HaveField|MatchJSON|BeNumerically)\(/,
    ],
    rs: [/\bassert_(?:eq|ne|matches)!\(|\bassert\w*!\s*\(?.*(?:==|!=)/],
    php: [/\bassert\w*\s*\(?.*(?:==|!=|Equal)|\bassert(?:Throws\w*|Same|Count|StringContainsString|StringStartsWith|StringEndsWith|MatchesRegularExpression|ArrayHasKey|Contains\w*|JsonStringEqualsJsonString|SameSize)\s*\(/],
    rb: [/\.(?:to|not_to|to_not)\s+(?:eq|eql|equal|match|include|contain_exactly|match_array|raise_error|have_attributes)\b|\bassert_(?:equal|same|includes|match|raises|in_delta|nil)\b|\bassert\w*\s*\(?.*(?:==|!=)/],
    swift: [/\bXCTAssert(?:Equal|Identical|NotEqual|NotIdentical|Nil|ThrowsError|GreaterThan|LessThan)\w*\(|\bXCTAssert\w*\(.*(?:==|!=)|#expect\(.*(?:==|!=)/],
    dart: [/\bexpect\([^;]*,\s*(?:equals|same|orderedEquals|unorderedEquals|closeTo|hasLength|containsAll|throwsA)\(|\bexpect\([^,;]+,\s*(?:-?\d[\w.]*|true|false|null|["'][^"']*["'])\s*\)\s*;/],
    ex: [/\bassert\w*\s*\(?.*(?:==|!=|=~|\s=\s)/],
  },
  // Any assertion, exact or not: used to see whether a test still checks anything.
  check: {
    js: [/(?<![\w$])expect\(|(?<![\w$])expect\.(?:soft|poll)\(|(?<![\w.$])assert\w*[\s.(]|\bsinon\.assert\.|\.should\(/],
    py: [/\bassert\w*[\s.(]|\bself\.assert\w*\(|\bpytest\.raises\(|\.assert_\w+\(/],
    jvm: [/\bassert\w*[\s.(<]|\bassert[A-Z]\w*\(|\bverify\(\s*[\w.]+\s*(?:,\s*\w+\([^()]*\)\s*)?\)\s*\.|\bverify(?:NoMoreInteractions|NoInteractions|ZeroInteractions)\(|\bshould(?:Be|NotBe|Equal|Contain|Throw|NotBeNull|BeNull|HaveSize)\w*\b|\bshould\s+(?:be|equal|not|contain)\b/],
    cs: [/\bAssert\.\w+|\.Should\(\)\.|\.Verify\(|\.Received\(/],
    // Gomega: Expect(x).To(Equal(y)), Eventually(f).Should(Succeed()).
    go: [/\bt\.(?:Error|Fatal)f?\(|\b(?:assert|require)\.[A-Z]\w*\(|\b(?:Expect|Eventually|Consistently|Ω)\(.*\)\s*\.\s*(?:To|NotTo|ToNot|Should|ShouldNot)\(/],
    rs: [/\b(?:debug_)?assert\w*!\(/],
    php: [/\bassert\w*[\s.(]|\bexpectException\w*\(|\bexpect\(/],
    rb: [/\bexpect\(|\bexpect\s*\{|\bassert\w*[\s.(]|\.should\b/],
    swift: [/\bXCTAssert\w*\(|\bXCTFail\(|#expect\(|#require\(/],
    dart: [/\bexpect(?:Later)?\(|\bverify\(/],
    ex: [/\bassert\w*[\s.(]|\brefute\b/],
  },
  // An exact value check replaced by a comparison. assert_ne! written as assert!(x != 0) checks the same thing, so only an equality
  // check that was replaced counts.
  compare: {
    js: [/\.(?:toBeGreaterThan|toBeGreaterThanOrEqual|toBeLessThan|toBeLessThanOrEqual)\(/],
    go: [/\b(?:assert|require)\.(?:Greater|GreaterOrEqual|Less|LessOrEqual|Positive|Negative|NotEqual)\(\s*t\b/],
    rs: [/\bassert!\(\s*[^;]*?(?:>=?|<=?|!=)[^;]*\)/],
  },
  equality: {
    js: [/\.(?:toBe|toEqual|toStrictEqual)\(\s*\S/],
    py: [/\bassertEquals?\(|\bassert\s+[^=!<>]+==/],
    jvm: [/\bassertEquals?\(|\.isEqualTo\(/],
    go: [/\b(?:assert|require)\.(?:Equal|Exactly|EqualValues)\(/],
    rs: [/\bassert_eq!\(/],
    swift: [/\bXCTAssertEqual\(/],
    php: [/\bassertEquals?\(/],
  },
  // The line that declares one test. Hooks and groups (test.beforeEach, describe) hold tests, they are none.
  test: {
    js: [/^\s*(?:it|test|xit|fit|xtest|specify)(?!\.(?:describe|before\w*|after\w*|use|step|extend|setTimeout|slow|info|fail|expect|suite|configure)\b)(?!(?:\.\w+)*\.(?:skip|fixme)\s*\(\s*[^"'`\s])(?:\.\w+)*(?<=\.(?:skipIf|runIf))\s*\(|^\s*(?:it|test|xit|fit|xtest|specify)(?!\.(?:describe|before\w*|after\w*|use|step|extend|setTimeout|slow|info|fail|expect|suite|configure)\b)(?!(?:\.\w+)*\.(?:skip|fixme)\s*\(\s*[^"'`\s])(?:\.\w+)*\s*(?:\(\s*(?:["'`[]|$|[\w.$]+\s*[,(+)])|`)/],
    py: [/^\s*(?:async\s+)?def\s+test/],
    // Ginkgo: It("...", func() { ... }) and table Entry("...", ...).
    go: [/^\s*func\s+(?:Test|Fuzz)\w*\(/, /^\s*(?:[FPX]?It|[FPX]?Entry|[FPX]?Specify)\(\s*["`]/],
    rs: [/^\s*#\[(?:\w+::)*\w*test\b[^\]]*\]/],
    java: [/^\s*public\s+void\s+test\w*\s*\(/],
    jvm: [/@(?:Test|ParameterizedTest|RepeatedTest|TestFactory|Property)\b/],
    kt: [/^\s*(?:it|test|should|scenario|expect)\s*\(\s*["]/],
    scala: [/^\s*(?:test|it|ignore|property)\s*\(\s*"/, /^\s*(?:it|they|ignore)\s+(?:should|must|can)\s+"/],
    groovy: [/^\s*def\s+["']/],
    cs: [/^\s*\[(?:\w*Fact|\w*Theory|Test|TestMethod|DataTestMethod|TestCase)\b/],
    php: [/^\s*(?:(?:public|protected|private|static|final)\s+)*function\s+test\w*\s*\(/, /^\s*(?:it|test)\s*\(\s*["']/, /^\s*#\[Test\]/],
    rb: [/^\s*[xf]?(?:it|specify|example|scenario|test)[\s(]+["']/, /^\s*def\s+test_/],
    swift: [/^\s*(?:(?:override|public|private|internal|@\w+)\s+)*func\s+test\w*\s*\(\s*\)/, /^\s*@Test\b/],
    dart: [/^\s*(?:test|testWidgets|blocTest\S*)\s*\(/],
    ex: [/^\s*(?:test|property)\s+"/],
  },
  // A block that holds tests.
  group: {
    js: [/^\s*(?:describe|xdescribe|fdescribe|context|suite|test\.describe)(?:\.\w+)*\s*\(/],
    rb: [/^\s*(?:RSpec\.)?[xf]?(?:describe|context|feature)[\s(]/],
    kt: [/^\s*(?:describe|context|feature|given)\s*\(\s*"/],
    dart: [/^\s*group\s*\(/],
    ex: [/^\s*describe\s+"/],
    py: [/^\s*class\s+Test\w*|^\s*class\s+\w*Tests?\b/],
  },
  suppress: {
    js: [/@ts-(?:ignore|nocheck)\b|eslint-disable|\b(?:istanbul|c8|v8)\s+ignore\b/],
    py: [/#\s*noqa\b|#\s*type:\s*ignore|#\s*pragma:\s*no cover/],
    go: [/\/\/\s*nolint\b/],
    java: [/@SuppressWarnings\b/],
    kt: [/@Suppress\b/],
    cs: [/^\s*#pragma\s+warning\s+disable\b/],
  },
  // One named warning or lint rule turned off leaves every test as it was; a blanket one can hide a broken test.
  namedSuppress: {
    js: [/eslint-disable(?:-next-line|-line)?\s+(?!\*\/)[@\w]/],
    py: [/#\s*noqa:\s*\w|#\s*type:\s*ignore\[\w/],
    go: [/\/\/\s*nolint:\s*\w/],
    jvm: [/@Suppress(?:Warnings)?\b/],
    cs: [/#pragma\s+warning\s+disable\s+\w/],
  },
  // Retries make a flaky test pass on a later try. In a test file only the test framework's own setting counts: retries: 3 given to
  // the client under test is the value the test is about.
  retry: {
    js: [/(?<![\w.$])jest\.retryTimes\(\s*[1-9]|\bthis\.retries\(\s*[1-9]|(?<![\w.$])(?:it|test|describe)(?:\.\w+)*\(.*\{[^{}]*\bretr(?:y|ies)\s*:\s*[1-9]|\.describe\.configure\(\s*\{[^}]*\bretries\s*:\s*[1-9]/],
    py: [/@pytest\.mark\.flaky\b|@flaky\b/],
    jvm: [/@RetryingTest\(|@Retry\b/],
    cs: [/\[(?:Retry|RetryFact|RetryTheory)\(\s*(?:MaxRetries\s*=\s*)?[1-9]/],
  },
  // A skip call inside a test.
  skipCall: {
    js: [/\b(?:t|this|ctx|context)\.skip\(|(?<![\w.$])pending\(/],
    py: [/\bpytest\.skip\(|\bself\.skipTest\(|\braise\s+(?:unittest\.)?SkipTest\b/],
    go: [/\bt\.Skip(?:Now|f)?\(|(?<![\w.])Skip\(\s*["`]/],
    php: [/(?:\$this->|self::|static::)markTest(?:Skipped|Incomplete)\(/],
    swift: [/\bthrow\s+XCTSkip\(/],
    rb: [/^\s*(?:skip|pending)(?:\s*$|\s*\(|\s+["'])/],
    cs: [/\bAssert\.(?:Ignore|Inconclusive|Skip)\(/],
  },
  // A mock or stub put in place of real code. Only calls that create a mock: an HTTP client's .patch() is not one.
  mock: {
    js: [/(?<![\w.$])(?:jest|vi)\.(?:mock|doMock|spyOn)\(|\bsinon\.(?:stub|replace|fake)\b|\.mock(?:ReturnValue|ResolvedValue|Implementation)(?:Once)?\(/],
    py: [/@(?:mock\.)?patch(?:\.object)?\(|\b(?:mock|mocker|unittest\.mock)\.patch(?:\.object)?\(/],
    jvm: [/\bMockito\.(?:mock|spy)\(|\bwhen\(.*\)\.thenReturn\(/],
  },
};

const PATTERNS = new Map();
/** Every pattern for the language of `path`. A language a pattern was not written for never matches it. */
export function patternsFor(path) {
  const lang = langOf(path);
  if (!PATTERNS.has(lang)) {
    const own = Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k, forLang(t, lang)]));
    // A line that declares a test or a group of tests.
    PATTERNS.set(lang, { lang, ...own, decl: new RegExp(`${own.test.source}|${own.group.source}`) });
  }
  return PATTERNS.get(lang);
}
