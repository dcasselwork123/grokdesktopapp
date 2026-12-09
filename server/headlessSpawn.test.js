"use strict";

const assert = require("assert");
const {
  buildHeadlessSpawnArgs,
  parseGrokVersionOutput,
  resolvePermissionMode,
} = require("./grokService");
const { PLAN_TOOLS } = require("./voiceGate");

let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log("ok -", name);
  } catch (err) {
    failed += 1;
    console.error("not ok -", name);
    console.error(err);
  }
}

test("parseGrokVersionOutput reads grok --version first line", () => {
  const parsed = parseGrokVersionOutput("grok 1.0.13 (5e9a58528b76) [stable]\n");
  assert.strictEqual(parsed.version, "1.0.13");
  assert.strictEqual(parsed.channel, "stable");
  assert.strictEqual(parsed.unified, false);
  assert.ok(parsed.raw.startsWith("grok 1.0.13"));
  assert.strictEqual(parseGrokVersionOutput("").version, null);
  const unified = parseGrokVersionOutput(
    "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]\n"
  );
  assert.strictEqual(unified.version, "2.0.15");
  assert.strictEqual(unified.channel, "unified");
  assert.strictEqual(unified.unified, true);
});

test("headless spawn always skips auto-update and streams json", () => {
  const args = buildHeadlessSpawnArgs({
    promptFile: "C:\\tmp\\p.txt",
    model: "grok-4.7",
    effort: "high",
    permissionMode: "bypassPermissions",
    cwd: "E:\\Dev\\GrokDesktop",
    sessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    newSession: true,
  });
  assert.strictEqual(args[0], "--no-auto-update");
  assert.ok(args.includes("--prompt-file"));
  assert.ok(args.includes("--output-format"));
  assert.strictEqual(args[args.indexOf("--output-format") + 1], "streaming-json");
  assert.ok(!args.includes("--no-plan"));
});

test("Safer headless spawn disables plan mode", () => {
  const args = buildHeadlessSpawnArgs({
    promptFile: "/tmp/p.txt",
    model: "grok-4.7",
    effort: "high",
    permissionMode: "dontAsk",
    cwd: "/tmp",
  });
  assert.ok(args.includes("--no-plan"));
  assert.strictEqual(resolvePermissionMode({ permissionMode: "dontAsk" }), "dontAsk");
});

test("voice plan spawn is read-only and --no-plan", () => {
  const args = buildHeadlessSpawnArgs({
    promptFile: "/tmp/p.txt",
    model: "grok-4.7",
    effort: "high",
    permissionMode: "bypassPermissions",
    cwd: "/tmp",
    voiceTurn: "plan",
  });
  assert.ok(args.includes("--no-auto-update"));
  assert.ok(args.includes("--tools"));
  assert.strictEqual(args[args.indexOf("--tools") + 1], PLAN_TOOLS);
  assert.ok(args.includes("--no-subagents"));
  assert.ok(args.includes("--no-plan"));
  assert.strictEqual(args[args.indexOf("--sandbox") + 1], "read-only");
});

if (failed) {
  process.exitCode = 1;
  throw new Error(`${failed} test(s) failed`);
}

console.log("all tests passed");
