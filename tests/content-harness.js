// Runs the real src/content.js against a fake LingQ Sentence View page (see
// fake-dom.js), with a clock the test moves and the player bridge's events
// scripted by the test. LingQ's markup here is only what content.js looks for.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const core = require("../src/core.js");
const { createDom } = require("./fake-dom.js");

const ORIGIN = "https://www.lingq.com";
const LESSON = "/en/learn/es/web/reader/39351008";
const SOURCES = ["core.js", "content.js"].map((file) =>
  fs.readFileSync(path.join(__dirname, "../src", file), "utf8"),
);
const { PLAYING, PAUSED, ENDED } = core.PLAYER_STATES;

// Five sentences of two seconds each: sentence n plays from 2(n - 1) to 2n.
const SENTENCES = [1, 2, 3, 4, 5].map((number) => ({
  timestamp: [(number - 1) * 2, number * 2],
  text: `Sentence ${number}.`,
}));

// Lets every queued microtask run, such as an observer's delivery or the
// continuation of content.js's sync().
const microtasks = () => new Promise((resolve) => setImmediate(resolve));

// Loads content.js on a lesson open at a sentence with its video showing.
// settings is the stored settings record.
async function loadContent({ settings, sentence = 2, sentences = SENTENCES } = {}) {
  const { window, document, Event, MouseEvent, MutationObserver } = createDom();
  let now = 1_000_000;
  let ids = 0;
  const timers = new Map();
  const commands = [];
  // The generation of the player content.js last bound.
  let generation = 0;
  const warnings = [];
  const storage = settings ? { [core.SETTINGS_KEY]: core.companionSettings(settings) } : {};

  const node = (tag, className, parent) => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    parent?.append(made);
    return made;
  };

  const reader = node("div", "is-sentence-mode", document.body);
  reader.id = "lesson-reader";
  const text = node("div", "sentence-text", reader);
  const container = node("div", "reader-container", node("div", "reader-container-wrapper", text));
  const portal = node("div", "", reader);
  portal.id = "sentence-video-player-portal";
  const previous = node("a", "button", node("div", "nav--left", reader));
  const next = node("a", "button next-page-button", node("div", "nav--right", reader));
  const progress = node("div", "rc-slider-with-marks", reader);
  progress.rect = { width: 1000, height: 10 };
  sentences.forEach((_, index) => {
    node("span", "rc-slider-dot", progress).style.left = `${(index / (sentences.length - 1)) * 100}%`;
  });
  node("div", "lesson-bottom", node("div", "main-footer", reader));
  // LingQ's video modal, in the container its React portal renders into.
  const openVideo = () => {
    const modal = node("div", "video-player is-active", node("div", "modal-container", document.body));
    node("iframe", "", modal).src =
      `https://www.youtube.com/embed/VQMZfw9CYaM?enablejsapi=1&origin=${encodeURIComponent(ORIGIN)}`;
  };
  openVideo();

  // LingQ as the companion sees it: one sentence showing, replaced on each
  // move. How real LingQ times a move is unknown here, so a test chooses: by
  // default a click on an arrow or the progress bar shows its sentence at
  // once, inside the click. With a lag, a second click steps on from the
  // sentence LingQ means to show, which is a guess too.
  const lingq = {
    // The sentence LingQ shows, and the one it means to show.
    sentence: 0,
    wanted: 0,
    // Every sentence LingQ moved to, in order.
    moves: [],
    // ms LingQ takes to show the sentence a click asked for.
    lag: 0,
    // Whether LingQ ignores clicks, as while one of its dialogs is open.
    ignoring: false,
    goTo(number) {
      const shown = document.createElement("span");
      shown.className = "sentence";
      shown.id = `s${number}`;
      node("span", "sentence-item", shown).textContent = sentences[number - 1].text;
      if (container.children[0]) container.children[0].replaceWith(shown);
      else container.append(shown);
      if (lingq.sentence) lingq.moves.push(number);
      lingq.sentence = lingq.wanted = number;
    },
    // Selects the sentence's word.
    select() {
      container.querySelector(".sentence-item").classList.add("is-selected");
    },
    deselect() {
      container.querySelector(".sentence-item").classList.remove("is-selected");
    },
    openVideo,
    // LingQ closes its video: it removes the modal's container from wherever
    // the container is.
    closeVideo() {
      document.querySelector(".modal-container").remove();
    },
    clicked(number) {
      if (lingq.ignoring || number < 1 || number > sentences.length) return;
      lingq.wanted = number;
      if (lingq.lag) timers.set(++ids, { at: now + lingq.lag, run: () => lingq.goTo(number) });
      else lingq.goTo(number);
    },
  };
  lingq.goTo(sentence);
  previous.addEventListener("click", () => lingq.clicked(lingq.wanted - 1));
  next.addEventListener("click", () => lingq.clicked(lingq.wanted + 1));
  progress.addEventListener("click", (event) => {
    lingq.clicked(Math.round((event.clientX / progress.rect.width) * (sentences.length - 1)) + 1);
  });

  // The page's own messages arrive in a later task, as postMessage's do.
  const deliver = (data) => {
    for (const { type, listener } of [...window.listeners]) {
      if (type === "message") listener({ source: window, origin: ORIGIN, data });
    }
  };
  window.postMessage = (data) => {
    if (data.direction === "to-player") commands.push(data);
    if (data.type === "bind") generation = data.generation;
    timers.set(++ids, { at: now, run: () => deliver(data) });
  };

  const context = vm.createContext({
    window,
    document,
    location: { href: `${ORIGIN}${LESSON}`, origin: ORIGIN, pathname: LESSON },
    chrome: {
      storage: {
        local: {
          get: async (keys) =>
            Object.fromEntries(
              [keys].flat().filter((key) => Object.hasOwn(storage, key)).map((key) => [key, storage[key]]),
            ),
          set: async (record) => void Object.assign(storage, record),
          remove: async (key) => void delete storage[key],
        },
      },
    },
    fetch: async () => ({ ok: true, json: async () => sentences }),
    console: { warn: (...message) => warnings.push(message.join(" ")) },
    Date: { now: () => now },
    setTimeout(run, ms = 0) {
      timers.set(++ids, { at: now + ms, run });
      return ids;
    },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    getComputedStyle: () => ({ fontSize: "16px", paddingTop: "0px", rowGap: "0px" }),
    innerWidth: 1280,
    innerHeight: 800,
    MouseEvent,
    MutationObserver,
    URL,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  for (const source of SOURCES) vm.runInContext(source, context);

  const page = {
    lingq,
    reader,
    document,
    Event,
    MouseEvent,
    warnings,
    // Moves the clock on, running each timer that comes due in order.
    async advance(ms) {
      const until = now + ms;
      await microtasks();
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= until);
        if (!due.length) break;
        const [id, timer] = due.reduce((first, entry) => (entry[1].at < first[1].at ? entry : first));
        timers.delete(id);
        now = Math.max(now, timer.at);
        timer.run();
        await microtasks();
      }
      now = until;
    },
    // Ends a task: lets what is already due happen, such as observers, posted
    // messages, and promises. Each action below is a task of its own and ends
    // this way, as in a browser.
    settle: () => page.advance(0),
    // An event from the player bridge for the player content.js last bound.
    async bridge(type, detail) {
      deliver(core.bridgeEvent(type, generation, detail));
      await page.settle();
    },
    // The video reports a state at a time.
    video: (state, currentTime) => page.bridge("state", { state, currentTime }),
    // A trusted press and release of a key, on the page.
    async key(key, code = `Key${key.toUpperCase()}`) {
      for (const type of ["keydown", "keyup"]) {
        document.body.dispatchEvent(new Event(type, { bubbles: true, isTrusted: true, key, code }));
        await page.settle();
      }
    },
    // The reader's own click, at clientX.
    async click(target, clientX = 0) {
      target.dispatchEvent(
        new MouseEvent("click", { bubbles: true, isTrusted: true, detail: 1, clientX }),
      );
      await page.settle();
    },
    // The commands posted since the last call, as [type, segment start] pairs
    // (a command without a segment is its type alone).
    sent() {
      return commands
        .splice(0)
        .map(({ type, segment }) => (segment ? [type, segment.start] : type));
    },
    // Whether Sentence Visibility hides the sentence's text.
    hidden: () => reader.classList.contains("lspc-sentence-hidden"),
    // Plays the active sentence from its start, as the Replay Now key does,
    // until the video reports it playing.
    async play() {
      await page.key("r");
      await page.video(PLAYING, sentences[lingq.sentence - 1].timestamp[0]);
    },
    // The video reaches the end of a sentence it was cued to play.
    boundary: (number = lingq.sentence) => page.video(ENDED, sentences[number - 1].timestamp[1]),
  };

  // The stored settings load, the first sync binds the player, and the bridge
  // reports it ready, which cues the sentence paused.
  await page.advance(100);
  await page.bridge("ready");
  return page;
}

module.exports = { loadContent, ...core.PLAYER_STATES };
