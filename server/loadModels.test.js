"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const prevHome = process.env.GROK_HOME;
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "gd-models-"));
process.env.GROK_HOME = tmpHome;

const { loadModels, DEFAULT_MODEL_ID, SELECTABLE_MODEL_IDS } = require("./grokService");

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

function writeCache(models) {
  fs.writeFileSync(
    path.join(tmpHome, "models_cache.json"),
    JSON.stringify({ models }),
    "utf8"
  );
}

function cacheEntry(id, name) {
  return {
    info: {
      id,
      name,
      hidden: false,
      reasoning_effort: "high",
      supports_reasoning_effort: true,
      reasoning_efforts: [{ id: "high", value: "high", label: "High", default: true }],
    },
  };
}

test("DEFAULT_MODEL_ID is grok-4.7", () => {
  assert.strictEqual(DEFAULT_MODEL_ID, "grok-4.7");
  assert.deepStrictEqual(SELECTABLE_MODEL_IDS, ["grok-4.7", "grok-4.6"]);
});

test("loadModels keeps only 4.7 then 4.6 when the CLI cache lists more", () => {
  writeCache({
    "grok-4.5": cacheEntry("grok-4.5", "Grok 4.5"),
    "grok-4.7-build-fast": cacheEntry("grok-4.7-build-fast", "Grok 4.7 Fast"),
    "grok-4.6": cacheEntry("grok-4.6", "Grok 4.6"),
    "grok-4.7": cacheEntry("grok-4.7", "Grok 4.7"),
  });
  const models = loadModels();
  assert.deepStrictEqual(
    models.map((m) => m.id),
    ["grok-4.7", "grok-4.6"]
  );
  assert.strictEqual(models[0].name, "Grok 4.7");
  assert.strictEqual(models[1].name, "Grok 4.6");
  assert.strictEqual(models[0].efforts[0].id, "high");
});

test("loadModels still offers 4.7 and 4.6 when the cache is empty", () => {
  writeCache({});
  const models = loadModels();
  assert.deepStrictEqual(
    models.map((m) => m.id),
    ["grok-4.7", "grok-4.6"]
  );
  assert.strictEqual(models[0].name, "Grok 4.7");
  assert.strictEqual(models[0].defaultEffort, "high");
  assert.ok(models[0].efforts.some((e) => e.id === "high" && e.default));
});

try {
  fs.rmSync(tmpHome, { recursive: true, force: true });
} catch {
  /* ignore */
}
if (prevHome === undefined) delete process.env.GROK_HOME;
else process.env.GROK_HOME = prevHome;

if (failed) {
  throw new Error(`${failed} test(s) failed`);
}
console.log("all tests passed");
