// Proves the per-entry env in tests/suites.json ({ file, env }): the env reaches ONLY that entry's child, plain string
// entries still run with the normal env, the secret-name scrub still applies to an entry's env, and an object entry with a
// blocked name (test-push.js) is still refused. Temp tree with a copy of scripts/run-tests.js; no network, nothing sent.
const fs = require("fs"), os = require("os"), path = require("path"), { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? "✅" : "❌"} ${m}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rte-")), marker = path.join(dir, "CANARY");
fs.mkdirSync(path.join(dir, "scripts")); fs.mkdirSync(path.join(dir, "tests"));
fs.copyFileSync(path.join(ROOT, "scripts", "run-tests.js"), path.join(dir, "scripts", "run-tests.js"));
const probe = (want) => `const v = process.env.ENTRY_ENV_PROBE, k = process.env.XAI_API_KEY; console.log((v === ${JSON.stringify(want)} && k === undefined ? "✅" : "❌") + " probe " + JSON.stringify({ v, k }));`;
fs.writeFileSync(path.join(dir, "tests", "test-plain.js"), probe(undefined));      // plain string entry: must NOT see the probe
fs.writeFileSync(path.join(dir, "tests", "test-with-env.js"), probe("1"));        // object entry: must see it (and no secret)
fs.writeFileSync(path.join(dir, "tests", "test-plain-2.js"), probe(undefined));    // listed after the object entry: still clean
fs.writeFileSync(path.join(dir, "scripts", "test-push.js"), `require("fs").writeFileSync(process.env.CANARY, "RAN"); console.log("✅ never");`);
fs.writeFileSync(path.join(dir, "tests", "suites.json"), JSON.stringify({ _note: "entry env probe",
  logic: ["tests/test-plain.js", { file: "tests/test-with-env.js", env: { ENTRY_ENV_PROBE: 1, XAI_API_KEY: "must-be-scrubbed" } }, "tests/test-plain-2.js",
    { file: "scripts/test-push.js", env: { ENTRY_ENV_PROBE: "1" } }], frozen: {}, broken: [], manual: [] }, null, 2));
const env = { ...process.env, CANARY: marker }; delete env.ENTRY_ENV_PROBE; delete env.XAI_API_KEY;
for (const k of Object.keys(env)) if (/^(FIREBASE|GOOGLE|FCM)/.test(k)) delete env[k];
const r = spawnSync(process.execPath, ["scripts/run-tests.js", "--offline", "--suite", "logic", "--jobs", "1", "--json", path.join(dir, "out.json")], { cwd: dir, env, encoding: "utf8", timeout: 30000 });
const out = `${r.stdout || ""}\n${r.stderr || ""}`;
let res = []; try { res = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")).results; } catch {}
const st = (f) => (res.find((x) => x.file === f) || {}).status;
ok(st("tests/test-with-env.js") === "PASS", `object entry { file, env }: its child sees ENTRY_ENV_PROBE=1 and no XAI_API_KEY (status ${st("tests/test-with-env.js")})`);
ok(st("tests/test-plain.js") === "PASS" && st("tests/test-plain-2.js") === "PASS", `plain string entries still run, without the other entry's env (before: ${st("tests/test-plain.js")}, after: ${st("tests/test-plain-2.js")})`);
ok(/REFUSED\s+scripts\/test-push\.js/.test(out) && !fs.existsSync(marker), "an object entry with a blocked name (scripts/test-push.js) is still refused, never spawned");
ok(/TOTAL: 3\/3 test files pass/.test(out) && r.status === 0, `runner TOTAL 3/3, exit ${r.status}`);
const l = spawnSync(process.execPath, ["scripts/run-tests.js", "--list", "--suite", "logic"], { cwd: dir, env, encoding: "utf8" });
ok(/RUN\s+tests\/test-with-env\.js/.test(l.stdout) && !/\[object Object\]/.test(l.stdout), "--list prints the object entry by its file name");
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
