// src/content.js on a fake LingQ page (see content-harness.js): what the
// reader and the video do, and what the companion then asks of LingQ and the
// player.
const test = require("node:test");
const assert = require("node:assert/strict");

const { loadContent } = require("./content-harness.js");

test("cues the active sentence paused once the player is ready", async () => {
  const page = await loadContent();

  assert.deepEqual(page.sent(), ["bind", ["seek", 2]]);
  assert.deepEqual(page.warnings, []);
});

test("Continue moves on once at a Sentence Boundary", async () => {
  const page = await loadContent({ settings: { playbackMode: "continue" } });
  await page.play();
  page.sent();

  await page.boundary();
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});
