// src/content.js on a fake LingQ page (see content-harness.js): what the
// reader and the video do, and what the companion then asks of LingQ and the
// player.
const test = require("node:test");
const assert = require("node:assert/strict");

const { loadContent, PLAYING } = require("./content-harness.js");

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

// #68: the Playback Mode's reaction used to run against the sentence the
// reader had just moved to, in the 40 ms before the companion cues it.
test("N just before a Sentence Boundary moves one sentence in Continue", async () => {
  const page = await loadContent({ settings: { playbackMode: "continue" } });
  await page.play();
  page.sent();

  await page.key("n");
  await page.boundary(2);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

test("LingQ's next arrow just before a Sentence Boundary moves one sentence in Continue", async () => {
  const page = await loadContent({ settings: { playbackMode: "continue" } });
  await page.play();
  page.sent();

  await page.click(page.reader.querySelector(".next-page-button"));
  await page.boundary(2);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

test("N just before a Sentence Boundary leaves the next sentence unheard under Listen First", async () => {
  const page = await loadContent({
    settings: { playbackMode: "pause", sentenceVisibility: "listen-first" },
  });
  await page.play();
  page.sent();

  await page.key("n");
  await page.boundary(2);
  await page.advance(100);
  await page.video(PLAYING, 4);

  assert.equal(page.hidden(), true);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

// The reader's own click on the progress bar arms no navigation, so this holds
// only while LingQ shows the clicked sentence at once.
test("a click on LingQ's progress bar just before a Sentence Boundary stays where it went", async () => {
  const page = await loadContent({ settings: { playbackMode: "continue" } });
  await page.play();
  page.sent();

  await page.click(page.reader.querySelector(".rc-slider-with-marks"), 750);
  await page.boundary(2);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [4]);
  assert.deepEqual(page.sent(), [["seek", 6]]);
});

test("N wins a Sentence Boundary that comes before LingQ shows the next sentence", async () => {
  const page = await loadContent({ settings: { playbackMode: "continue" } });
  page.lingq.lag = 60;
  await page.play();
  page.sent();

  await page.key("n");
  await page.boundary(2);
  await page.advance(200);

  // The video waits at the boundary for LingQ, and Continue presses nothing.
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), ["pause", ["seek-play", 4]]);
});

test("N then P around a Sentence Boundary plays the sentence the reader came back to", async () => {
  const page = await loadContent();
  await page.play();
  page.sent();

  await page.key("n");
  await page.boundary(2);
  await page.key("p");
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3, 2]);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);
});

test("a navigation LingQ ignores holds off the Playback Mode's reaction for a second at most", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  page.lingq.ignoring = true;
  await page.play();
  page.sent();

  // Within the second, the video only pauses at the boundary.
  await page.key("n");
  await page.boundary(2);
  await page.advance(100);
  assert.deepEqual(page.sent(), ["pause"]);

  // After it, Repeat replays as usual.
  await page.play();
  page.sent();
  await page.key("n");
  await page.advance(1001);
  await page.boundary(2);
  await page.advance(100);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);
  assert.deepEqual(page.lingq.moves, []);
});

test("a Sentence Boundary after the reader leaves Sentence View runs no reaction", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.sent();

  page.reader.classList.remove("is-sentence-mode");
  await page.boundary(2);
  await page.advance(100);

  // The only pause is the one that hands the video back to LingQ.
  assert.deepEqual(page.sent(), ["pause"]);
  assert.deepEqual(page.warnings, []);
});

test("a player report after a dropped Sentence Boundary doesn't move the reader", async () => {
  const page = await loadContent({ sentence: 3 });
  await page.play();
  page.sent();

  // P shows s2 at once, s3's boundary is dropped, and the video plays on.
  await page.key("p");
  await page.boundary(3);
  await page.video(PLAYING, 6.05);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [2]);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);
});
