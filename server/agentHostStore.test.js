"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  parseAgentTranscript,
  listAgentHostSessions,
  chooseSessionMessages,
  removeAgentHostSession,
} = require("./agentHostStore");
const {
  listSessions,
  loadSessionMessages,
  classifyAuthData,
  toPublicSession,
} = require("./grokService");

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

function withGrokHome(home, fn) {
  const prev = process.env.GROK_HOME;
  process.env.GROK_HOME = home;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.GROK_HOME;
    else process.env.GROK_HOME = prev;
  }
}

const SESSION_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("parseAgentTranscript keeps user text and tool calls, skips bootstrap and tool results", () => {
  const text = [
    JSON.stringify({
      role: "user",
      message: { content: [{ type: "text", text: "<user_info>windows</user_info>" }] },
    }),
    JSON.stringify({
      role: "user",
      message: {
        content: [{ type: "text", text: "<user_query>\nSay pong\n</user_query>" }],
      },
    }),
    JSON.stringify({
      role: "assistant",
      message: {
        content: [
          { type: "text", text: "pong" },
          { type: "tool_use", id: "call_1", name: "read_file", input: { path: "README.md" } },
        ],
      },
    }),
    JSON.stringify({
      role: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "call_1", content: "file" }] },
    }),
  ].join("\n");
  const messages = parseAgentTranscript(text);
  assert.strictEqual(messages.length, 2);
  assert.strictEqual(messages[0].role, "user");
  assert.strictEqual(messages[0].text, "Say pong");
  assert.strictEqual(messages[1].role, "assistant");
  assert.strictEqual(messages[1].text, "pong");
  assert.strictEqual(messages[1].tools[0].name, "read_file");
});

test("listSessions includes a Grok Build 2 session and hides subagent origin", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gd-agent-host-"));
  const cwd = "E:\\Dev\\GrokDesktop";
  const childId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
  try {
    const sessionDir = path.join(home, "agent-host", "sessions", SESSION_ID);
    const childDir = path.join(home, "agent-host", "sessions", childId);
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.mkdirSync(childDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, "meta.json"),
      JSON.stringify({
        sessionId: SESSION_ID,
        title: "Unified chat",
        workspacePaths: [cwd],
        createdAtMs: Date.parse("2026-12-08T12:00:00Z"),
        updatedAtMs: Date.parse("2026-12-08T12:05:00Z"),
        origin: "cli",
      })
    );
    fs.writeFileSync(
      path.join(childDir, "meta.json"),
      JSON.stringify({
        sessionId: childId,
        title: "Child agent",
        workspacePaths: [cwd],
        createdAtMs: Date.parse("2026-12-08T12:01:00Z"),
        updatedAtMs: Date.parse("2026-12-08T12:02:00Z"),
        origin: "subagent",
      })
    );
    const transcriptDir = path.join(
      home,
      "agent-host",
      "projects",
      "Dev-GrokDesktop",
      "agent-transcripts",
      SESSION_ID
    );
    fs.mkdirSync(transcriptDir, { recursive: true });
    fs.writeFileSync(
      path.join(transcriptDir, `${SESSION_ID}.jsonl`),
      JSON.stringify({
        role: "assistant",
        message: { content: [{ type: "text", text: "hello from unified" }] },
      }) + "\n"
    );

    withGrokHome(home, () => {
      const listed = listAgentHostSessions(home);
      assert.strictEqual(listed.length, 2);
      const sidebar = listSessions({ limit: 20 });
      assert.ok(sidebar.some((s) => s.id === SESSION_ID && s.title === "Unified chat"));
      assert.ok(!sidebar.some((s) => s.id === childId));
      const loaded = loadSessionMessages(SESSION_ID);
      assert.strictEqual(loaded.messages.length, 1);
      assert.strictEqual(loaded.messages[0].text, "hello from unified");
      const pub = toPublicSession(loaded.session);
      assert.strictEqual(pub.path, undefined);
      assert.strictEqual(pub.transcriptPath, undefined);
      assert.strictEqual(pub.agentHostPath, undefined);
      assert.strictEqual(pub.title, "Unified chat");
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("newer agent transcript wins over a frozen legacy updates.jsonl", () => {
  const chosen = chooseSessionMessages({
    legacyMessages: [{ role: "user", text: "old" }],
    legacyMtime: 10,
    agentMessages: [{ role: "assistant", text: "new" }],
    agentMtime: 20,
  });
  assert.strictEqual(chosen.source, "agent-transcript");
  assert.strictEqual(chosen.messages[0].text, "new");
  const legacy = chooseSessionMessages({
    legacyMessages: [{ role: "user", text: "old" }],
    legacyMtime: 30,
    agentMessages: [],
    agentMtime: 0,
  });
  assert.strictEqual(legacy.source, "legacy");
});

test("unified CLI does not treat a legacy auth.x.ai login as signed in", () => {
  const data = {
    "https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828": {
      key: "legacy-token",
      refresh_token: "refresh",
      email: "person@example.com",
      auth_mode: "oidc",
      oidc_issuer: "https://auth.x.ai",
    },
  };
  const unified = classifyAuthData(data, { unified: true });
  assert.strictEqual(unified.valid, false);
  assert.strictEqual(unified.reason, "needs_unified_login");
  assert.strictEqual(unified.email, "person@example.com");
  const legacy = classifyAuthData(data, { unified: false });
  assert.strictEqual(legacy.valid, true);
  const signed = classifyAuthData(
    {
      ...data,
      "cursor::session": {
        key: "cursor-token",
        refresh_token: "cursor-refresh",
        email: "person@example.com",
        auth_mode: "oidc",
        oidc_issuer: "https://cursor.com",
      },
    },
    { unified: true }
  );
  assert.strictEqual(signed.valid, true);
  assert.strictEqual(signed.reason, "ok");
});

test("removeAgentHostSession deletes the sqlite dir and transcript", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gd-agent-host-rm-"));
  const sessionDir = path.join(home, "agent-host", "sessions", SESSION_ID);
  const transcriptDir = path.join(
    home,
    "agent-host",
    "projects",
    "proj",
    "agent-transcripts",
    SESSION_ID
  );
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.mkdirSync(transcriptDir, { recursive: true });
  fs.writeFileSync(path.join(sessionDir, "meta.json"), "{}");
  fs.writeFileSync(path.join(transcriptDir, `${SESSION_ID}.jsonl`), "{}\n");
  removeAgentHostSession(home, SESSION_ID);
  assert.strictEqual(fs.existsSync(sessionDir), false);
  assert.strictEqual(fs.existsSync(transcriptDir), false);
  fs.rmSync(home, { recursive: true, force: true });
});

if (failed) {
  process.exitCode = 1;
  throw new Error(`${failed} test(s) failed`);
}

console.log("all tests passed");
