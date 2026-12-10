// One test for each bug fixed in src/content.js before it had tests of its
// own. Each names the issue or commit of the fix it guards.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const core = require("../src/core.js");
const { loadContent, PLAYING, PAUSED } = require("./content-harness.js");

const status = (page) => page.document.querySelector(".lspc-status").textContent;
const message = (kind) => core.companionStatus(kind).message;
// A failed assert.equal on two DOM nodes prints the whole fake DOM and never
// finishes, so nodes are compared by identity.
const same = (actual, expected, what) => assert.ok(actual === expected, what);

// #56 (d79d405): the companion moved LingQ's modal out of the container React
// rendered it into, and LingQ's removeChild threw when the video closed.
test("the video's modal stays inside LingQ's container when the companion moves it (#56)", async () => {
  const page = await loadContent();
  const container = page.document.querySelector(".modal-container");

  assert.equal(container.parentNode.id, "sentence-video-player-portal");
  same(page.document.querySelector(".video-player").parentNode, container, "modal left its container");
});

test("a container LingQ removed with its video is not put back (#56)", async () => {
  const page = await loadContent();

  page.lingq.closeVideo();
  await page.advance(100);

  same(page.document.querySelector(".modal-container"), null, "the container came back");
  assert.deepEqual(page.warnings, []);
});

test("leaving Sentence View hands the container back to where LingQ put it (#56)", async () => {
  const page = await loadContent();
  const container = page.document.querySelector(".modal-container");

  page.reader.classList.remove("is-sentence-mode");
  await page.advance(100);

  same(container.parentNode, page.document.body, "container not back in <body>");
  same(page.document.querySelector(".video-player").parentNode, container, "modal left its container");
});

// #40 (58372ea): a press between two pixels landed on the one to its left,
// which in a long lesson's progress bar is the sentence before.
test("a followed seek presses the progress mark at its nearest whole pixel (#40)", async () => {
  const sentences = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({
    timestamp: [(number - 1) * 2, number * 2],
    text: `Sentence ${number}.`,
  }));
  const page = await loadContent({ sentence: 5, sentences });
  const pressed = [];
  page.document
    .querySelector(".rc-slider-with-marks")
    .addEventListener("click", (event) => pressed.push(event.clientX));

  // Sentence 2's mark is at 1/7 of a 1000 px bar: 142.86 px.
  await page.video(PAUSED, 2.5);
  await page.advance(100);

  assert.deepEqual(pressed, [143]);
  assert.deepEqual(page.lingq.moves, [2]);
});

// #47 (74739aa): a blocked play left the press-Play status up after the
// player was bound again.
test("a player bound again after a blocked play no longer asks for Play (#47)", async () => {
  const page = await loadContent();
  await page.play();
  await page.key(" ", "Space");
  await page.video(PAUSED, 3);
  // The browser blocks the play that Space resumes.
  await page.key(" ", "Space");
  await page.bridge("blocked");
  assert.equal(status(page), message("paused"));

  // LingQ remounts the frame, and the companion binds the new player.
  const frame = page.document.querySelector("iframe");
  const remounted = page.document.createElement("iframe");
  remounted.src = frame.src;
  frame.replaceWith(remounted);
  await page.advance(100);
  await page.bridge("ready");
  await page.video(PAUSED, 2);

  assert.equal(status(page), message("ready"));
});

// #47 (43a6ba7): a click on LingQ's YouTube button cued the sentence paused,
// and the player stayed black until Space.
const youtubeButton = (page) => {
  const button = page.document.createElement("button");
  const icon = page.document.createElement("span");
  icon.className = "svg-icon--videoYT-s";
  button.append(icon);
  page.reader.append(button);
  return icon;
};

test("the reader's click on LingQ's YouTube button plays the sentence once the video opens (#47)", async () => {
  const page = await loadContent();
  const icon = youtubeButton(page);
  page.lingq.closeVideo();
  await page.advance(100);
  page.sent();

  await page.click(icon);
  page.lingq.openVideo();
  await page.advance(100);
  await page.bridge("ready");

  assert.deepEqual(page.sent().slice(-1), [["seek-play", 2]]);
});

test("a click the companion made on LingQ's YouTube button cues the sentence paused (#47)", async () => {
  const page = await loadContent();
  const icon = youtubeButton(page);
  page.lingq.closeVideo();
  await page.advance(100);
  page.sent();

  icon.dispatchEvent(new page.MouseEvent("click", { bubbles: true }));
  page.lingq.openVideo();
  await page.advance(100);
  await page.bridge("ready");

  assert.deepEqual(page.sent().slice(-1), [["seek", 2]]);
});

// #35 (45c318f): a companion button kept focus after a mouse click, so the
// next Space pressed the button again instead of toggling playback.
test("a mouse click on Replay Now returns focus to the page, and a keyboard press keeps it (#35)", async () => {
  const page = await loadContent();
  const replay = page.document.querySelector("[aria-label='Replay Now']");
  const press = async (detail) => {
    replay.focus();
    replay.dispatchEvent(new page.MouseEvent("click", { bubbles: true, isTrusted: true, detail }));
    await page.settle();
  };

  await press(1);
  same(page.document.activeElement, page.document.body, "a mouse click kept focus");
  assert.deepEqual(page.sent().slice(-1), [["seek-play", 2]]);

  await press(0);
  same(page.document.activeElement, replay, "a keyboard press lost focus");
});

// #27 (c3fa957, 6c668d8): Space reached LingQ, which played its lesson audio,
// and a held Space toggled playback again and again.
test("Space never reaches LingQ, and a held Space acts once (#27)", async () => {
  const page = await loadContent();
  const heard = [];
  for (const type of ["keydown", "keyup"]) {
    page.document.addEventListener(type, (event) => heard.push(event.type));
  }
  const send = async (type, repeat = false) => {
    const event = new page.Event(type, {
      bubbles: true,
      cancelable: true,
      isTrusted: true,
      key: " ",
      code: "Space",
      repeat,
    });
    page.document.body.dispatchEvent(event);
    await page.settle();
    return event;
  };
  page.sent();

  const down = await send("keydown");
  await send("keydown", true);
  await send("keydown", true);
  await send("keyup");
  // The video starts, so a toggle the repeats queued would be sent now.
  await page.video(PLAYING, 2);

  assert.deepEqual(heard, []);
  assert.equal(down.defaultPrevented, true);
  assert.equal(page.sent().length, 1);
});
