// src/content.js on a fake LingQ page (see content-harness.js): what the
// reader and the video do, and what the companion then asks of LingQ and the
// player.
const test = require("node:test");
const assert = require("node:assert/strict");

const { loadContent, UNSTARTED, PLAYING, PAUSED, BUFFERING } = require("./content-harness.js");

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

// #66: a second Space before the video reported PLAYING replayed again
// instead of pausing, because a wait's release bypassed the playback queue.
const space = (page) => page.key(" ", "Space");

test("a double Space in a Repeat Vocabulary Hold replays once, then pauses", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  assert.deepEqual(page.sent().slice(-1), ["pause"]);

  await space(page);
  await space(page);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);

  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("a double Space in a Repeat Boundary Delay replays once, then pauses", async () => {
  const page = await loadContent({
    settings: { playbackMode: "repeat", boundaryDelay: { kind: "seconds", seconds: 3 } },
  });
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await space(page);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);

  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("a double Space in a Continue Boundary Delay moves on once, then pauses", async () => {
  const page = await loadContent({
    settings: { playbackMode: "continue", boundaryDelay: { kind: "seconds", seconds: 3 } },
  });
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await space(page);
  await page.advance(100);
  // The old sentence is never replayed.
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);

  await page.video(PLAYING, 4);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("a double Space in a Continue Vocabulary Hold moves on once, then pauses", async () => {
  const page = await loadContent({ settings: { playbackMode: "continue" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await space(page);
  await page.advance(100);
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);

  await page.video(PLAYING, 4);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("a double Space in Listen First's pause moves on once, then pauses", async () => {
  const page = await loadContent({
    settings: { playbackMode: "continue", sentenceVisibility: "listen-first" },
  });
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await space(page);
  await page.advance(100);
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);

  await page.video(PLAYING, 4);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("one Space in a wait acts and keeps playing", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await page.video(PLAYING, 2);
  await page.advance(100);

  assert.deepEqual(page.sent(), [["seek-play", 2]]);
});

test("a third Space after a double Space in a wait plays again", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  await space(page);
  await space(page);
  await page.video(PLAYING, 2);
  await page.video(PAUSED, 2.5);
  page.sent();

  await space(page);

  assert.deepEqual(page.sent(), ["play"]);
});

test("a pause queued in a wait still follows a slow start", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  await space(page);
  await space(page);
  page.sent();

  await page.video(BUFFERING, 2);
  await page.advance(2500);
  assert.deepEqual(page.sent(), []);

  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("a paused report on the way to PLAYING keeps the queued pause", async () => {
  for (const time of [0.1, 2]) {
    const page = await loadContent({ settings: { playbackMode: "repeat" } });
    await page.play();
    page.lingq.select();
    await page.boundary();
    await page.video(PAUSED, 4);
    await space(page);
    await space(page);
    page.sent();

    // The report can stand a while, as long as no key is pressed meanwhile.
    await page.video(PAUSED, time);
    await page.advance(1500);
    await page.video(PLAYING, 2);

    assert.deepEqual(page.sent(), ["pause"]);
  }
});

test("Show on Pause keeps the sentence hidden through a slow start after a wait", async () => {
  const page = await loadContent({
    settings: {
      playbackMode: "repeat",
      boundaryDelay: { kind: "seconds", seconds: 3 },
      sentenceVisibility: "show-on-pause",
    },
  });
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  assert.equal(page.hidden(), false);

  await space(page);
  await page.video(BUFFERING, 2);
  await page.advance(2500);
  assert.equal(page.hidden(), true);

  // The play settles paused, and the sentence shows again.
  await page.video(PAUSED, 2);
  assert.equal(page.hidden(), false);
});

test("outside a wait, a second Space during a slow start still queues its pause", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await page.advance(2500);
  await space(page);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);

  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("outside a wait, a second Space stays a pause when a paused report stood before the start", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await page.video(PAUSED, 2);
  await page.advance(1200);
  await space(page);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);

  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent(), ["pause"]);
});

// A wait's release now waits in the queue for PLAYING. A queued command the
// video will never answer is given up, so Space isn't left waiting behind it.
const continueDelay = () =>
  loadContent({
    settings: { playbackMode: "continue", boundaryDelay: { kind: "seconds", seconds: 3 } },
  });

test("Space works again a second after a wait's move on that LingQ ignored", async () => {
  const page = await continueDelay();
  page.lingq.ignoring = true;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await page.advance(1001);
  await space(page);

  assert.deepEqual(page.lingq.moves, []);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);
});

test("a pause queued behind a move on that LingQ ignored never fires late", async () => {
  const page = await continueDelay();
  page.lingq.ignoring = true;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await space(page);
  await page.advance(1001);
  // The reader starts the video from YouTube's own player.
  await page.video(PLAYING, 4);

  assert.equal(page.sent().includes("pause"), false);
});

test("Space plays once a wait's replay has settled paused", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  await space(page);
  await page.video(PAUSED, 2);
  page.sent();

  await page.advance(1001);
  await space(page);

  assert.deepEqual(page.sent(), ["play"]);
});

test("Space works again a second after a pause the video never reported", async () => {
  const page = await continueDelay();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  await space(page);
  await space(page);
  await page.advance(100);
  await page.video(PLAYING, 4);
  assert.deepEqual(page.sent().slice(-2), [["seek-play", 4], "pause"]);

  await page.advance(1001);
  await space(page);

  assert.deepEqual(page.sent(), ["play"]);
});

test("a pause reported late still lets the play queued behind it through", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4);
  await space(page);
  await space(page);
  await space(page);
  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent().slice(-2), [["seek-play", 2], "pause"]);

  await page.advance(1100);
  await page.video(PAUSED, 2.5);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);

  // The report that sent the replay isn't its answer, so Space still pauses.
  await page.advance(1100);
  await space(page);
  await page.video(PLAYING, 2);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("Space plays once a wait's replay has settled at the video's start or unstarted", async () => {
  for (const [settled, time] of [[PAUSED, 0.1], [UNSTARTED, 0]]) {
    const page = await loadContent({ sentence: 1, settings: { playbackMode: "repeat" } });
    await page.play();
    page.lingq.select();
    await page.boundary();
    await page.video(PAUSED, 2);
    await space(page);
    await page.video(settled, time);
    page.sent();

    await page.advance(1001);
    await space(page);

    assert.equal(page.sent().length, 1);
  }
});

test("Space works again after a move on and then N that LingQ both ignored", async () => {
  const page = await continueDelay();
  page.lingq.ignoring = true;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  await space(page);
  await page.key("n");
  page.sent();

  await page.advance(1001);
  await space(page);

  assert.deepEqual(page.sent(), [["seek-play", 2]]);
});

// #63: after the pause at a Sentence Boundary, a video started from YouTube's
// own player played on while the reader stayed on the old sentence.
test("a video started from YouTube's player after a boundary pause takes the reader along", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  assert.deepEqual(page.sent().slice(-1), ["pause"]);

  await page.video(PLAYING, 4.05);
  await page.advance(100);
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);

  // The bridge reports the play it resumed for the cue. The next Sentence
  // Boundary then gets the Playback Mode's reaction again.
  await page.video(PLAYING, 4.05);
  await page.boundary(3);
  assert.deepEqual(page.sent(), ["pause"]);
  assert.deepEqual(page.lingq.moves, [3]);
});

test("a video started from YouTube's player ends a Vocabulary Hold and takes the reader along", async () => {
  const page = await loadContent({ settings: { playbackMode: "repeat" } });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  await page.video(PLAYING, 4.05);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

test("a video started from YouTube's player ends a Boundary Delay and moves on once", async () => {
  const page = await continueDelay();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  await page.video(PLAYING, 4.05);
  await page.advance(100);
  // The bridge reports the play it resumed for the cue.
  await page.video(PLAYING, 4.05);
  // The delay would have run out by now.
  await page.advance(3500);
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);

  // The next Sentence Boundary waits out its own delay, then moves on.
  await page.boundary(3);
  await page.video(PAUSED, 6.02);
  await page.advance(3100);
  assert.deepEqual(page.lingq.moves, [3, 4]);
});

test("a playing report still on its way when the boundary pause was sent moves nothing", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PLAYING, 4.01);
  await page.video(PAUSED, 4.02);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, []);
  assert.deepEqual(page.sent().slice(-1), ["pause"]);
});

test("a video started from YouTube's player after the last sentence's boundary plays on", async () => {
  const page = await loadContent({ sentence: 5 });
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 10.02);
  page.sent();

  await page.video(PLAYING, 10.05);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, []);
  assert.deepEqual(page.sent(), []);
  assert.deepEqual(page.warnings, []);
});

test("a video started from YouTube's player at an earlier sentence takes the reader back", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  // YouTube's bar is dragged back while paused, then the video is played.
  await page.video(PAUSED, 0.5);
  await page.video(PLAYING, 0.5);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [1]);
  assert.deepEqual(page.sent(), [["seek-play", 0]]);
});

test("a video started from YouTube's player inside the sentence replays it without moving", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  await page.video(PLAYING, 3);
  await page.boundary();

  assert.deepEqual(page.lingq.moves, []);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("a second playing report before LingQ shows the next sentence follows once", async () => {
  const page = await loadContent();
  page.lingq.lag = 200;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  await page.video(PLAYING, 4.05);
  await page.video(PLAYING, 4.1);
  await page.advance(300);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

test("a video started from YouTube's player after a Vocabulary Hold ended in a pause takes the reader along", async () => {
  const page = await loadContent();
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  // The hold ends in Pause mode's pause, which the paused video never reports.
  page.lingq.deselect();
  await page.settle();
  page.sent();

  await page.video(PLAYING, 4.05);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

test("a video started from YouTube's player in the Boundary Delay after a Vocabulary Hold takes the reader along", async () => {
  const page = await loadContent({
    settings: { playbackMode: "repeat", boundaryDelay: { kind: "seconds", seconds: 3 } },
  });
  await page.play();
  page.lingq.select();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.lingq.deselect();
  await page.settle();
  page.sent();

  await page.video(PLAYING, 4.05);
  await page.advance(100);
  await page.video(PLAYING, 4.05);
  await page.advance(3500);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

test("Space after a reported boundary pause replays the sentence without moving", async () => {
  const page = await loadContent();
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  await space(page);
  await page.video(PLAYING, 2);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, []);
  assert.deepEqual(page.sent(), [["seek-play", 2]]);
});

test("a play elsewhere after a seek followed while paused takes the reader along", async () => {
  const page = await loadContent();
  await page.play();
  await space(page);
  await page.video(PAUSED, 3);
  page.sent();

  // YouTube's bar is dragged while paused, and the reader follows.
  await page.video(PAUSED, 7);
  await page.advance(100);
  assert.deepEqual(page.lingq.moves, [4]);
  assert.deepEqual(page.sent(), [["seek", 6]]);

  // No report comes for the cue's seek to a paused video. The bar is
  // dragged again, then the video is played.
  await page.video(PAUSED, 1);
  await page.video(PLAYING, 1);
  await page.advance(100);
  assert.deepEqual(page.lingq.moves, [4, 1]);
  assert.deepEqual(page.sent(), [["seek-play", 0]]);
});

test("a video started from YouTube's player ends Listen First's pause and moves on once", async () => {
  const page = await loadContent({
    settings: { playbackMode: "continue", sentenceVisibility: "listen-first" },
  });
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4.02);
  page.sent();

  await page.video(PLAYING, 4.05);
  await page.advance(100);
  await page.video(PLAYING, 4.05);
  await page.advance(100);

  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);
});

// A wait's move on is answered by the play of the sentence it lands on. When
// the reader moves again before that play starts, LingQ ends on a sentence the
// companion only cues paused, or on the one the wait was at, which it doesn't
// cue at all. The queue used to wait for a play that never came.
const progressBar = (page) => page.reader.querySelector(".rc-slider-with-marks");
// gap: the ms between Space and the reader's move. Within 40 ms the next
// sentence isn't cued yet, and after it the sentence is cued to play.
const unplayedMoves = [
  {
    name: "P took back",
    act: (page) => page.key("p"),
    moves: [3, 2],
    cued: [],
    sentence: 2,
  },
  {
    name: "N passed while LingQ lagged",
    lag: 60,
    act: (page) => page.key("n"),
    moves: [3, 4],
    cued: [["seek", 6]],
    sentence: 4,
  },
  {
    name: "N passed 45 ms later while LingQ lagged",
    lag: 60,
    gap: 45,
    act: (page) => page.key("n"),
    moves: [3, 4],
    cued: [["seek-play", 4], ["seek", 6]],
    sentence: 4,
  },
  {
    name: "a progress bar click passed",
    act: (page) => page.click(progressBar(page), 750),
    moves: [3, 4],
    cued: [["seek", 6]],
    sentence: 4,
  },
  {
    name: "a progress bar click passed 100 ms later",
    gap: 100,
    act: (page) => page.click(progressBar(page), 750),
    moves: [3, 4],
    cued: [["seek-play", 4], ["seek", 6]],
    sentence: 4,
  },
];

// The reader's presses up to the sentence the move on left unplayed.
async function unplayedMove({ lag = 0, gap = 0, act, moves, cued }, presses = 1) {
  const page = await continueDelay();
  page.lingq.lag = lag;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  for (let press = 0; press < presses; press += 1) await space(page);
  await page.advance(gap);
  await act(page);
  await page.advance(400);
  assert.deepEqual(page.lingq.moves, moves);
  assert.deepEqual(page.sent(), cued);
  return page;
}

for (const move of unplayedMoves) {
  const start = (move.sentence - 1) * 2;
  // The video reports a paused cue, or nothing at all.
  const reporting = move.cued.length ? [true, false] : [false];

  test(`Space plays after a wait's move on that ${move.name}`, async () => {
    for (const reports of reporting) {
      const page = await unplayedMove(move);
      if (reports) await page.video(PAUSED, start);

      await space(page);
      assert.deepEqual(page.sent(), [reports ? "play" : ["seek-play", start]]);

      // The press was a play of its own, so the next one pauses.
      await page.video(PLAYING, start);
      await space(page);
      assert.deepEqual(page.sent(), ["pause"]);
    }
  });

  test(`Space still plays seconds after a wait's move on that ${move.name}`, async () => {
    for (const reports of reporting) {
      const page = await unplayedMove(move);
      if (reports) await page.video(PAUSED, start);

      await page.advance(1800);
      await space(page);
      assert.deepEqual(page.sent(), [reports ? "play" : ["seek-play", start]]);
    }
  });

  test(`a pause queued behind a wait's move on that ${move.name} never fires late`, async () => {
    for (const reports of reporting) {
      const page = await unplayedMove(move, 2);
      if (reports) await page.video(PAUSED, start);
      await page.advance(1800);

      // Replay Now plays the sentence, and no press from before follows it.
      await page.key("r");
      await page.video(PLAYING, start);
      await page.video(PAUSED, start + 0.5);

      assert.deepEqual(page.sent(), [["seek-play", start]]);
    }
  });
}

test("a double Space while LingQ lags still moves on once, then pauses", async () => {
  const page = await continueDelay();
  page.lingq.lag = 60;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await space(page);
  await page.advance(200);
  assert.deepEqual(page.lingq.moves, [3]);
  assert.deepEqual(page.sent(), [["seek-play", 4]]);

  await page.video(PLAYING, 4);
  assert.deepEqual(page.sent(), ["pause"]);
});

// A move that is armed plays its sentence, so the queued pause follows it.
// In the last row LingQ shows the move on's sentence when N is pressed and
// N's own only later, so the sentence between is cued paused on the way.
for (const [name, key, gap, moves, cued, lag = 0] of [
  ["N before a wait's move on is cued", "n", 0, [3, 4], [["seek-play", 6]]],
  ["N after a wait's move on is cued", "n", 100, [3, 4], [["seek-play", 4], ["seek-play", 6]]],
  ["P after a wait's move on is cued", "p", 100, [3, 2], [["seek-play", 4], ["seek-play", 2]]],
  ["N that LingQ shows late", "n", 70, [3, 4], [["seek", 4], ["seek-play", 6]], 60],
]) {
  test(`${name} plays the sentence it goes to, and a queued pause follows`, async () => {
    const page = await continueDelay();
    page.lingq.lag = lag;
    await page.play();
    await page.boundary();
    await page.video(PAUSED, 4);
    page.sent();

    await space(page);
    await space(page);
    await page.advance(gap);
    await page.key(key);
    await page.advance(300);
    assert.deepEqual(page.lingq.moves, moves);
    assert.deepEqual(page.sent(), cued);

    await page.video(PLAYING, cued.at(-1)[1]);
    assert.deepEqual(page.sent(), ["pause"]);
  });
}

test("Space before the play of an N that LingQ shows late queues its pause", async () => {
  const page = await continueDelay();
  page.lingq.lag = 60;
  await page.play();
  await page.boundary();
  await page.video(PAUSED, 4);
  page.sent();

  await space(page);
  await page.advance(70);
  await page.key("n");
  await page.advance(300);
  assert.deepEqual(page.sent(), [["seek", 4], ["seek-play", 6]]);

  await space(page);
  assert.deepEqual(page.sent(), []);
  await page.video(PLAYING, 6);
  assert.deepEqual(page.sent(), ["pause"]);
});

test("outside a wait, a pause queued before two late moves still follows their play", async () => {
  const page = await loadContent();
  page.lingq.lag = 60;
  await page.play();
  await space(page);
  await page.video(PAUSED, 3);
  page.sent();

  await space(page);
  await space(page);
  await page.key("n");
  await page.advance(70);
  await page.key("n");
  await page.advance(300);
  assert.deepEqual(page.lingq.moves, [3, 4]);
  assert.deepEqual(page.sent().at(-1), ["seek-play", 6]);

  await page.video(PLAYING, 6);
  assert.deepEqual(page.sent(), ["pause"]);
});

// A paused cue ends any play on its way, whichever press started it.
for (const [name, settings] of [
  ["a Repeat wait's replay", { playbackMode: "repeat", boundaryDelay: { kind: "seconds", seconds: 3 } }],
  ["a play outside a wait", {}],
]) {
  test(`Space plays after a progress bar click cut ${name} short`, async () => {
    for (const reports of [true, false]) {
      const page = await loadContent({ settings });
      await page.play();
      await page.boundary();
      await page.video(PAUSED, 4);
      page.sent();

      // The second press queues a pause behind the play.
      await space(page);
      await space(page);
      await page.click(progressBar(page), 750);
      await page.advance(100);
      assert.deepEqual(page.sent(), [["seek-play", 2], ["seek", 6]]);
      if (reports) await page.video(PAUSED, 6);

      await space(page);
      assert.deepEqual(page.sent(), [reports ? "play" : ["seek-play", 6]]);
      await page.video(PLAYING, 6);
      await page.advance(100);
      assert.deepEqual(page.sent(), []);
    }
  });
}

test("a paused cue leaves a queued pause and the play behind it their turn", async () => {
  const page = await loadContent();
  await page.play();
  page.sent();

  await space(page);
  await space(page);
  await page.click(progressBar(page), 750);
  await page.advance(100);
  assert.deepEqual(page.sent(), ["pause", ["seek", 6]]);

  await page.video(PAUSED, 6);
  assert.deepEqual(page.sent(), ["play"]);
});
