"use strict";

const fs = require("fs");
const path = require("path");
const { isSafeSessionId, resolveUnderSessionsRoot } = require("./sessionId");
const { extractMediaPaths } = require("./sessionMedia");

const DESKTOP_META_FILE = ".desktop.json";

function agentHostRoot(grokHome) {
  return path.join(grokHome, "agent-host");
}

function agentHostSessionsDir(grokHome) {
  return path.join(agentHostRoot(grokHome), "sessions");
}

function agentHostProjectsDir(grokHome) {
  return path.join(agentHostRoot(grokHome), "projects");
}

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function readDesktopTitle(sessionDir) {
  const data = safeReadJson(path.join(sessionDir, DESKTOP_META_FILE));
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const title = typeof data.title === "string" ? data.title.trim() : "";
  return title || null;
}

function msToIso(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  try {
    return new Date(n).toISOString();
  } catch {
    return null;
  }
}

function readSmallText(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size > 4096) return null;
    const text = fs.readFileSync(filePath, "utf8").trim();
    return text || null;
  } catch {
    return null;
  }
}

function fileMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs || 0;
  } catch {
    return 0;
  }
}

function projectName(cwd) {
  if (!cwd) return "unknown";
  const normalized = String(cwd).replace(/[\\/]+$/, "");
  const base = path.basename(normalized);
  return base || normalized;
}

function firstWorkspace(meta) {
  const list = meta && meta.workspacePaths;
  if (!Array.isArray(list)) return null;
  for (const item of list) {
    if (typeof item === "string" && item.trim()) return item.trim();
  }
  return null;
}

/**
 * Grok Build 2 marks child agents on meta. A parent id alone is a fork or
 * side chat and still belongs in the sidebar.
 */
function sessionKindFromMeta(meta) {
  if (!meta || typeof meta !== "object") return null;
  const direct = meta.sessionKind || meta.session_kind;
  if (typeof direct === "string" && direct.trim()) return direct.trim().toLowerCase();
  if (meta.isSubagent === true || meta.is_subagent === true) return "subagent";
  const origin = typeof meta.origin === "string" ? meta.origin.trim().toLowerCase() : "";
  if (origin === "subagent" || origin.startsWith("subagent_") || origin.startsWith("subagent-")) {
    return origin;
  }
  return null;
}

function findAgentHostSessionDir(grokHome, sessionId) {
  if (!grokHome || !isSafeSessionId(sessionId)) return null;
  const dir = resolveUnderSessionsRoot(agentHostSessionsDir(grokHome), sessionId);
  if (!dir) return null;
  try {
    if (!fs.statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  return dir;
}

function findAgentHostTranscript(grokHome, sessionId) {
  if (!grokHome || !isSafeSessionId(sessionId)) return null;
  const projects = agentHostProjectsDir(grokHome);
  let entries;
  try {
    entries = fs.readdirSync(projects, { withFileTypes: true });
  } catch {
    return null;
  }
  const name = `${sessionId}.jsonl`;
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const file = path.join(projects, entry.name, "agent-transcripts", sessionId, name);
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      /* next project */
    }
  }
  return null;
}

function contentParts(message) {
  if (message == null) return [];
  if (typeof message === "string") return [{ type: "text", text: message }];
  const content = message.content != null ? message.content : message;
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (Array.isArray(content)) return content.filter((part) => part && typeof part === "object");
  if (typeof content === "object" && typeof content.text === "string") return [content];
  return [];
}

function partText(part) {
  if (!part || typeof part !== "object") return "";
  if (typeof part.text === "string") return part.text;
  if (typeof part.content === "string") return part.content;
  return "";
}

function extractUserQuery(text) {
  const m = String(text).match(/<user_query>\s*([\s\S]*?)\s*<\/user_query>/i);
  if (m) return m[1].trim();
  return String(text).trim();
}

function isIgnorableUserText(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return true;
  const hasQuery = /<user_query>/i.test(trimmed);
  if (/^<user_info>/i.test(trimmed) && !hasQuery) return true;
  if (/^<system-reminder>/i.test(trimmed) && !hasQuery) return true;
  return false;
}

function isToolResultPart(part) {
  const kind = String((part && (part.type || part.kind)) || "").toLowerCase();
  return kind === "tool_result" || kind === "tool_result_chunk";
}

function isToolUsePart(part) {
  const kind = String((part && (part.type || part.kind)) || "").toLowerCase();
  return kind === "tool_use" || kind === "tool_call" || kind === "tool-call";
}

function messageFromAgentLine(obj) {
  if (!obj || typeof obj !== "object") return null;
  const role = obj.role || obj.type;
  if (role !== "user" && role !== "assistant") return null;
  const parts = contentParts(obj.message != null ? obj.message : obj);
  const ts = obj.timestamp != null ? obj.timestamp : null;

  if (role === "user") {
    const texts = [];
    let sawNonTool = false;
    for (const part of parts) {
      if (isToolResultPart(part)) continue;
      sawNonTool = true;
      const text = partText(part);
      if (text) texts.push(text);
    }
    if (!sawNonTool) return null;
    const raw = texts.join("\n").trim();
    if (!raw || isIgnorableUserText(raw)) return null;
    const text = extractUserQuery(raw);
    if (!text) return null;
    return { role: "user", text, ts };
  }

  let text = "";
  const tools = [];
  for (const part of parts) {
    const kind = String((part && (part.type || part.kind)) || "").toLowerCase();
    if (kind === "reasoning" || kind === "thinking" || kind === "redacted_thinking") continue;
    if (isToolUsePart(part)) {
      const name = part.name || part.toolName || "tool";
      tools.push({
        id: part.id || part.toolCallId || null,
        title: part.title || name,
        status: part.status || "completed",
        name,
        media: extractMediaPaths(part),
      });
      continue;
    }
    if (kind === "text" || kind === "output_text" || (!kind && typeof part.text === "string")) {
      text += partText(part);
    }
  }
  text = text.trim();
  if (!text && !tools.length) return null;
  return { role: "assistant", text, tools, ts };
}

function parseAgentTranscript(text) {
  const messages = [];
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const message = messageFromAgentLine(obj);
    if (message) messages.push(message);
  }
  return messages;
}

function loadAgentTranscriptFile(filePath) {
  if (!filePath) return [];
  try {
    return parseAgentTranscript(fs.readFileSync(filePath, "utf8"));
  } catch {
    return [];
  }
}

function peekTranscriptTitle(filePath) {
  const messages = loadAgentTranscriptFile(filePath);
  const user = messages.find((m) => m.role === "user" && m.text);
  if (!user) return null;
  const line = user.text.replace(/\s+/g, " ").trim();
  if (!line) return null;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

function synthesizeAgentHostMeta(grokHome, sessionDir) {
  const meta = safeReadJson(path.join(sessionDir, "meta.json"));
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
  const id = typeof meta.sessionId === "string" && meta.sessionId ? meta.sessionId : path.basename(sessionDir);
  if (!isSafeSessionId(id)) return null;
  const cwd = firstWorkspace(meta);
  const transcriptPath = findAgentHostTranscript(grokHome, id);
  const desktopTitle = readDesktopTitle(sessionDir);
  let title = desktopTitle || (typeof meta.title === "string" ? meta.title.trim() : "") || null;
  if (!title) title = (transcriptPath && peekTranscriptTitle(transcriptPath)) || id;
  return {
    id,
    title,
    cwd,
    project: projectName(cwd),
    createdAt: msToIso(meta.createdAtMs),
    updatedAt: msToIso(meta.updatedAtMs) || msToIso(meta.createdAtMs),
    model: readSmallText(path.join(sessionDir, "grok-session-model")),
    effort: readSmallText(path.join(sessionDir, "grok-session-effort")),
    numMessages: 0,
    sessionKind: sessionKindFromMeta(meta),
    archived: meta.isArchived === true,
    path: sessionDir,
    legacyPath: null,
    agentHostPath: sessionDir,
    transcriptPath,
    store: "unified",
  };
}

function listAgentHostSessions(grokHome) {
  const dir = agentHostSessionsDir(grokHome);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const sessions = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    if (!isSafeSessionId(entry.name)) continue;
    const sessionDir = resolveUnderSessionsRoot(dir, entry.name);
    if (!sessionDir) continue;
    const meta = synthesizeAgentHostMeta(grokHome, sessionDir);
    if (!meta || meta.archived) continue;
    sessions.push(meta);
  }
  return sessions;
}

function legacyTranscriptMtime(sessionPath) {
  if (!sessionPath) return 0;
  return Math.max(
    fileMtimeMs(path.join(sessionPath, "updates.jsonl")),
    fileMtimeMs(path.join(sessionPath, "chat_history.jsonl"))
  );
}

/**
 * Prefer the Grok Build 2 transcript once it is at least as new as the
 * legacy jsonl. Unified keeps writing the new file and leaves updates.jsonl
 * frozen at the last 1.x turn.
 */
function chooseSessionMessages({ legacyMessages, legacyMtime, agentMessages, agentMtime }) {
  const legacy = Array.isArray(legacyMessages) ? legacyMessages : [];
  const agent = Array.isArray(agentMessages) ? agentMessages : [];
  if (agent.length && agentMtime >= legacyMtime) return { messages: agent, source: "agent-transcript" };
  if (legacy.length) return { messages: legacy, source: "legacy" };
  if (agent.length) return { messages: agent, source: "agent-transcript" };
  return { messages: [], source: null };
}

function rmIfExists(target) {
  if (!target) return;
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    /* locked or already gone */
  }
}

function removeAgentHostSession(grokHome, sessionId) {
  if (!grokHome || !isSafeSessionId(sessionId)) return;
  const transcript = findAgentHostTranscript(grokHome, sessionId);
  rmIfExists(findAgentHostSessionDir(grokHome, sessionId));
  if (transcript) rmIfExists(path.dirname(transcript));
}

function legacySessionDirFor(grokHome, cwd, sessionId) {
  if (!grokHome || !isSafeSessionId(sessionId)) return null;
  const group = encodeURIComponent(cwd || "unknown");
  return resolveUnderSessionsRoot(path.join(grokHome, "sessions"), group, sessionId);
}

module.exports = {
  agentHostSessionsDir,
  findAgentHostSessionDir,
  findAgentHostTranscript,
  parseAgentTranscript,
  loadAgentTranscriptFile,
  listAgentHostSessions,
  synthesizeAgentHostMeta,
  sessionKindFromMeta,
  legacyTranscriptMtime,
  chooseSessionMessages,
  fileMtimeMs,
  removeAgentHostSession,
  legacySessionDirFor,
};
