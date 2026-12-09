(function exposeLingqPlaybackCore(root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.LingqPlaybackCore = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function createCore() {
  "use strict";

  const SOURCE = "lingq-sentence-playback-companion";
  const VERSION = 1;
  const PLAYER_STATES = Object.freeze({
    UNSTARTED: -1,
    ENDED: 0,
    PLAYING: 1,
    PAUSED: 2,
    BUFFERING: 3,
    CUED: 5,
  });

  function readerLesson(pathname) {
    const match = String(pathname || "").match(
      /^\/[^/]+\/learn\/([^/]+)\/web\/reader\/(\d+)(?:\/|$)/,
    );
    if (!match) return null;

    const [, language, lessonId] = match;
    return {
      key: `${language}:${lessonId}`,
      endpoint: `/api/v3/${encodeURIComponent(language)}/lessons/${lessonId}/sentences/`,
    };
  }

  function activeSegment(sentences, sentenceId) {
    const match = String(sentenceId || "").match(/^s([1-9]\d*)$/);
    if (!Array.isArray(sentences) || !match) return null;

    const sentenceNumber = Number(match[1]);
    const timestamp = sentences[sentenceNumber - 1]?.timestamp;
    if (
      !Array.isArray(timestamp) ||
      timestamp.length !== 2 ||
      !Number.isFinite(timestamp[0]) ||
      !Number.isFinite(timestamp[1]) ||
      timestamp[0] < 0 ||
      timestamp[1] <= timestamp[0]
    ) {
      return null;
    }

    return { sentenceNumber, start: timestamp[0], end: timestamp[1] };
  }

  function sentenceResponse(value) {
    return Array.isArray(value) ? value : null;
  }

  function sentenceAtTime(sentences, time) {
    if (!Array.isArray(sentences) || !sentences.length || !Number.isFinite(time)) {
      return null;
    }

    let previousEnd = 0;
    for (let index = 0; index < sentences.length; index += 1) {
      const timestamp = sentences[index]?.timestamp;
      if (
        !Array.isArray(timestamp) ||
        timestamp.length !== 2 ||
        !Number.isFinite(timestamp[0]) ||
        !Number.isFinite(timestamp[1]) ||
        timestamp[0] < 0 ||
        timestamp[0] < previousEnd ||
        timestamp[1] <= timestamp[0]
      ) {
        return null;
      }
      previousEnd = timestamp[1];
    }
    const index = sentences.findIndex(({ timestamp }) => time < timestamp[1]);
    return index < 0 ? sentences.length : index + 1;
  }

  // The sentence a settled seek selects. A Timing Offset's shift moves every
  // sentence alike, so the time maps through LingQ's bounds moved by the shift.
  // Pad is left out, so padded neighbors never overlap here. The active
  // sentence keeps any time inside its own played segment (segment), or as
  // far before it as a play resumes (RESUME_WINDOW), so its padded start or
  // end, or a play that resumed just short of it, never moves LingQ to a
  // neighbor.
  function seekTarget(sentences, currentSentence, time, settled, synchronizing, timing = {}) {
    if (!settled || synchronizing || !Number.isSafeInteger(currentSentence)) return null;
    const { shift = 0, segment = null } = timing;
    if (segment && time >= segment.start - RESUME_WINDOW && time < segment.end) return null;
    const target = sentenceAtTime(sentences, time - shift);
    return target && target !== currentSentence ? target : null;
  }

  // Timing Offset: a lesson's { shift, pad } in seconds. The shift moves every
  // sentence earlier (negative) or later in 0.1 s steps, up to 5 s either way.
  // The pad widens each segment at both ends in 0.05 s steps, up to 0.5 s.
  const TIMING_SHIFT_LIMIT = 5;
  const TIMING_PAD_LIMIT = 0.5;
  // The shortest segment left when a shift pushes a sentence past either end
  // of the video.
  const TIMING_MIN_SEGMENT = 0.1;

  function stepped(value, limitLow, limitHigh, steps) {
    if (!Number.isFinite(value)) return 0;
    const rounded = Math.round(Math.min(limitHigh, Math.max(limitLow, value)) * steps) / steps;
    return rounded || 0;
  }

  function timingOffset(value) {
    return {
      shift: stepped(value?.shift, -TIMING_SHIFT_LIMIT, TIMING_SHIFT_LIMIT, 10),
      pad: stepped(value?.pad, 0, TIMING_PAD_LIMIT, 20),
    };
  }

  // A sentence's bounds as the companion plays them: LingQ's bounds moved by
  // the shift and widened by the pad, rounded to the millisecond, within 0 and
  // the video's duration (when known). A sentence pushed past an end keeps
  // TIMING_MIN_SEGMENT there, so its start stays before its end. The rounding
  // comes first, so a float residue can't round the end down onto the start.
  function offsetSegment(bounds, offset, duration) {
    const { shift, pad } = timingOffset(offset);
    const limit = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
    // With no offset, LingQ's bounds pass unrounded.
    const round = shift || pad ? (time) => Math.round(time * 1000) / 1000 : (time) => time;
    const at = (time) => Math.min(limit, Math.max(0, round(time)));
    let start = at(bounds.start + shift - pad);
    let end = at(bounds.end + shift + pad);
    if (end <= start) {
      end = at(start + TIMING_MIN_SEGMENT);
      start = at(end - TIMING_MIN_SEGMENT);
    }
    return { start, end };
  }

  // How the settings panel shows an offset: "+0.5 s", "−0.3 s", or "0.0 s"
  // for the shift, and "0.15 s" for the pad.
  function timingText(offset) {
    const { shift, pad } = timingOffset(offset);
    const sign = shift > 0 ? "+" : shift < 0 ? "−" : "";
    return { shift: `${sign}${Math.abs(shift).toFixed(1)} s`, pad: `${pad.toFixed(2)} s` };
  }

  // The segment Continue plays next. With a pad, the previous segment's end
  // (previousEnd) can lie past the next segment's start. When the video
  // stopped there, within the RESUME_WINDOW the bridge allows for lag, it
  // plays on from where it stands instead of hearing the overlap twice. Any
  // other time, such as a seek during a Boundary Delay, and any lesson without
  // an overlap, plays the next segment as it is.
  function continuedSegment(segment, time, previousEnd) {
    return Number.isFinite(time) &&
      previousEnd > segment.start &&
      time >= previousEnd &&
      time <= previousEnd + RESUME_WINDOW &&
      time < segment.end
      ? { start: time, end: segment.end }
      : segment;
  }

  // Stored Timing Offsets: one record of lesson key to { shift, pad, changed },
  // kept apart from the settings record. changed is when the lesson's offset
  // last changed, in ms. A lesson back at no shift and no pad leaves it, and
  // only the TIMING_LESSON_LIMIT most recently changed lessons stay. Storage
  // returns a record's keys sorted, so changed decides, not key order.
  const TIMING_KEY = "timingOffsets";
  const TIMING_LESSON_LIMIT = 200;

  function timingRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }

  function storedTiming(record, lessonKey) {
    return timingOffset(timingRecord(record)[lessonKey]);
  }

  function savedTiming(record, lessonKey, offset, now) {
    const next = { ...timingRecord(record) };
    delete next[lessonKey];
    const value = timingOffset(offset);
    if (value.shift || value.pad) next[lessonKey] = { ...value, changed: now };
    const changed = (key) => (Number.isFinite(next[key]?.changed) ? next[key].changed : 0);
    const oldest = Object.keys(next).sort((a, b) => changed(a) - changed(b));
    for (const key of oldest.slice(0, Math.max(0, oldest.length - TIMING_LESSON_LIMIT))) {
      delete next[key];
    }
    return next;
  }

  function youtubeEmbedId(value, baseUrl, origin) {
    try {
      const url = new URL(value, baseUrl);
      const youtube = ["www.youtube.com", "youtube.com", "www.youtube-nocookie.com"];
      const id = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]+)$/)?.[1];
      return youtube.includes(url.hostname) &&
        id &&
        url.searchParams.get("enablejsapi") === "1" &&
        url.searchParams.get("origin") === origin
        ? id
        : null;
    } catch {
      return null;
    }
  }

  function initialCue(sentences, sentenceId, playerAvailable) {
    return playerAvailable ? activeSegment(sentences, sentenceId) : null;
  }

  function cueCommand(cue, request, now) {
    const requested =
      cue.activation &&
      Boolean(request) &&
      request.lessonKey === cue.lessonKey &&
      now <= request.until;
    return cue.play || requested ? "seek-play" : "seek";
  }

  function adjacentSentence(sentenceNumber, sentenceCount, direction) {
    if (
      !Number.isSafeInteger(sentenceNumber) ||
      !Number.isSafeInteger(sentenceCount) ||
      sentenceNumber < 1 ||
      sentenceCount < 1 ||
      !["previous", "next"].includes(direction)
    ) {
      return null;
    }

    const target = sentenceNumber + (direction === "next" ? 1 : -1);
    return target >= 1 && target <= sentenceCount ? target : null;
  }

  function explicitPlayback(playerState, currentTime, segment) {
    if (playerState === PLAYER_STATES.PLAYING) return "pause";
    if (
      playerState === PLAYER_STATES.ENDED ||
      !validSegment(segment) ||
      !Number.isFinite(currentTime) ||
      currentTime < segment.start ||
      currentTime >= segment.end
    ) {
      return "load";
    }
    return "play";
  }

  // What Play or Pause does, and the player state it leads to. A wait at the
  // Sentence Boundary releases into its action (release, from waitRelease):
  // Continue moves on ("next") when LingQ's next arrow is there to press
  // (canMoveOn), and Repeat replays the sentence ("load"). With no such
  // release, the player's state decides. The command is queued with the state
  // it leads to, and a second press before the video reports that state is
  // decided from it. So after a release that press pauses, and never acts a
  // second time. released marks a command that released a wait.
  function toggleCommand(release, canMoveOn, playerState, currentTime, segment) {
    const command =
      release === "next" && canMoveOn
        ? "next"
        : release === "repeat"
          ? "load"
          : explicitPlayback(playerState, currentTime, segment);
    return {
      command,
      expectedState: command === "pause" ? PLAYER_STATES.PAUSED : PLAYER_STATES.PLAYING,
      released: Boolean(release),
    };
  }

  // A pause is reported within moments, and a paused report that has stood
  // this long is where the video settled.
  const PLAYBACK_SETTLE_MS = 1000;

  // Whether the command at the head of the playback queue (head: { command,
  // sent, released }, sent being when) will never get the report it waits
  // for, so that nothing holds up Play or Pause or acts late. The answer is
  // null, or:
  // - "done" for a pause whose report never came. The pause is taken as done
  //   and the queue moves on to the command behind it.
  // - "ignored" for Continue's move on once LingQ ignored the navigation
  //   (moveIgnored). The queue is given up.
  // - "unplayed" for Continue's move on once it landed with no play to
  //   follow: a sync has seen every navigation LingQ was asked for land, with
  //   the player ready (moveLanded), and no play is on its way (synchronizing
  //   isn't "play"). The reader moved again before the next sentence was
  //   cued, and LingQ ended on the sentence the wait was at, which isn't cued
  //   again. The queue is given up.
  // - "paused" for a wait's release that settled paused. The queue is given
  //   up and the press at hand plays, which is what it did before a release
  //   was queued. This is only decided when Play or Pause is pressed
  //   (deciding), while synchronizing is still "play" and the video's last
  //   report since the head was sent (reported: { state, at }, or null) is
  //   PAUSED, CUED or UNSTARTED and has stood. A report that only passes by,
  //   as one can before PLAYING, changes nothing.
  // Any other play waits as long as the video takes to start, so a second
  // press during a slow start stays a pause. A paused cue ends that wait: the
  // content script gives the queue up when it sends one (see cuePending).
  function playbackUnanswered(
    head,
    { now, moveIgnored, moveLanded, deciding, synchronizing, reported },
  ) {
    if (head.command === "pause") {
      return now - head.sent > PLAYBACK_SETTLE_MS ? "done" : null;
    }
    if (head.command === "next" && moveIgnored) return "ignored";
    if (head.command === "next" && moveLanded && synchronizing !== "play") return "unplayed";
    const settledPaused =
      head.released &&
      deciding &&
      synchronizing === "play" &&
      Boolean(reported) &&
      [PLAYER_STATES.PAUSED, PLAYER_STATES.CUED, PLAYER_STATES.UNSTARTED].includes(reported.state) &&
      now - reported.at > PLAYBACK_SETTLE_MS;
    return settledPaused ? "paused" : null;
  }

  // A play cued within this many seconds of where the video stands resumes
  // there rather than seek.
  const RESUME_WINDOW = 0.25;

  function segmentTransition(play, currentTime, segment) {
    return play &&
      validSegment(segment) &&
      Number.isFinite(currentTime) &&
      currentTime >= segment.start - RESUME_WINDOW &&
      currentTime <= segment.start + RESUME_WINDOW &&
      currentTime < segment.end
      ? "resume"
      : "seek";
  }

  function playbackMode(value) {
    return ["pause", "continue", "repeat"].includes(value) ? value : "pause";
  }

  const SETTINGS_KEY = "settings";
  // Before the settings record, the Playback Mode was stored on its own.
  const LEGACY_MODE_KEY = "playbackMode";

  function boundaryDelay(value) {
    if (
      value?.kind === "seconds" &&
      Number.isInteger(value.seconds) &&
      value.seconds >= 1 &&
      value.seconds <= 10
    ) {
      return { kind: "seconds", seconds: value.seconds };
    }
    return value?.kind === "reading" ? { kind: "reading" } : { kind: "off" };
  }

  const SENTENCE_VISIBILITIES = ["always", "listen-first", "show-on-pause"];

  function sentenceVisibility(value) {
    return SENTENCE_VISIBILITIES.includes(value) ? value : "always";
  }

  function companionSettings(value) {
    return {
      playbackMode: playbackMode(value?.playbackMode),
      boundaryDelay: boundaryDelay(value?.boundaryDelay),
      sentenceVisibility: sentenceVisibility(value?.sentenceVisibility),
      neighborSentences: value?.neighborSentences !== false,
    };
  }

  function storedSettings(stored) {
    return companionSettings(
      stored?.[SETTINGS_KEY] ?? { playbackMode: stored?.[LEGACY_MODE_KEY] },
    );
  }

  // One second for every 15 characters of the sentence, from 1 to 15 seconds.
  function readingSeconds(text) {
    const length = [...String(text ?? "").trim()].length;
    return Math.min(15, Math.max(1, Math.round(length / 15)));
  }

  // Seconds to wait at a Sentence Boundary before the action runs. Only
  // Continue's next sentence and Repeat's replay wait.
  function boundaryWait(action, delay, text) {
    if (!["next", "repeat"].includes(action)) return 0;
    if (delay.kind === "seconds") return delay.seconds;
    return delay.kind === "reading" ? readingSeconds(text) : 0;
  }

  // The Playback Mode's reaction at a Sentence Boundary, and the seconds the
  // Boundary Delay waits before it. hidden says the sentence's text was hidden
  // when its play reached the boundary. Listen First reveals it there, and with
  // no Boundary Delay to read it in, Continue and Repeat "reveal": they pause
  // until Play, which then moves on or replays.
  function boundaryReaction(settings, hasNext, selectionOpen, text, hidden) {
    const action = boundaryAction(settings.playbackMode, hasNext, selectionOpen);
    const wait = boundaryWait(action, settings.boundaryDelay, text);
    return hidden &&
      !wait &&
      settings.sentenceVisibility === "listen-first" &&
      ["next", "repeat"].includes(action)
      ? { action: "reveal", wait: 0 }
      : { action, wait };
  }

  // Show on Pause counts the video as paused when it isn't playing or
  // buffering and the companion isn't about to play it. A Vocabulary Hold, a
  // Boundary Delay, and Pause at end all stop it. At a Sentence Boundary (ENDED),
  // Continue and Repeat start their play at once, so only a boundary that stays
  // counts.
  function videoPaused(playerState, playPending) {
    return (
      !playPending &&
      ![PLAYER_STATES.PLAYING, PLAYER_STATES.BUFFERING].includes(playerState)
    );
  }

  // Whether the active sentence's text shows. listened: its first play has
  // reached the Sentence Boundary. requested: the reader clicked the hidden text
  // or pressed one of LingQ's word keys. selected: it holds a word or phrase
  // selection, which LingQ can make itself. failed: the video can't play, so
  // nothing would ever show it.
  function sentenceShown(visibility, { paused, listened, requested, selected, failed }) {
    if (requested || selected || failed) return true;
    if (visibility === "listen-first") return listened;
    if (visibility === "show-on-pause") return paused;
    return true;
  }

  // Whether Neighbor Sentences show. Under Listen First they never do: the
  // sentences after this one haven't been heard yet.
  function showsNeighbors(settings) {
    return settings.neighborSentences && settings.sentenceVisibility !== "listen-first";
  }

  // The Neighbor Sentences after the active sentence: up to count of them,
  // fewer near the lesson's end, and none when the active sentence is unknown.
  // Numbers count from 1, like LingQ's sentence ids.
  function neighborSentences(sentences, sentenceNumber, count) {
    if (
      !Array.isArray(sentences) ||
      !Number.isSafeInteger(sentenceNumber) ||
      sentenceNumber < 1 ||
      sentenceNumber > sentences.length
    ) {
      return [];
    }
    return sentences
      .slice(sentenceNumber, sentenceNumber + count)
      .map((sentence, index) => ({
        number: sentenceNumber + 1 + index,
        text: typeof sentence?.text === "string" ? sentence.text.trim() : "",
      }))
      .filter(({ text }) => text);
  }

  // The video's height, in px, while Neighbor Sentences show, from the
  // window's height and the root font size. Short windows (41.25rem or less)
  // keep their own layout. Taller ones give the neighbors 4rem more than the
  // layout without them, but never drop below the 21.25rem the short layout
  // reaches at its top, so a taller window never has a smaller video. Until
  // the window is 49.25rem tall, the video stays at that floor and neighbors
  // take only the height left.
  function neighborVideoHeight(viewport, rem) {
    if (viewport <= 41.25 * rem) return Math.max(4.5 * rem, viewport - 20 * rem);
    return Math.max(21.25 * rem, viewport - 28 * rem);
  }

  // How many Neighbor Sentences fit in the height left under the active
  // sentence: the most leading ones whose heights add up to no more than it.
  function neighborCount(heights, available) {
    let used = 0;
    let count = 0;
    for (const height of heights) {
      used += height;
      if (!(used <= available)) break;
      count += 1;
    }
    return count;
  }

  // What the companion does with an event on a Neighbor Sentence: "play" its
  // sentence, or "keep" the event from LingQ. A press and Enter are all kept,
  // and only a single click or a fresh Enter plays, so a double click moves one
  // sentence. Other keys are left alone (null).
  function neighborAction(event) {
    const key = event.type === "keydown" || event.type === "keyup";
    if (key && event.key !== "Enter") return null;
    const play =
      event.type === "keydown" ? !event.repeat : event.type === "click" && event.detail <= 1;
    return play ? "play" : "keep";
  }

  // Whether a press starts where a click that moved the page just was: the
  // rest of a double click. A click that plays a Neighbor Sentence moves LingQ
  // to that sentence, and one on Focus or Exit Focus changes the layout, so
  // LingQ's words or word panel may now lie under the pointer. A press's
  // pointerdown carries no click count, so time and place decide.
  const FOLLOW_MS = 1000;
  const FOLLOW_PX = 8;

  function followsMovingClick(press, click) {
    return (
      Boolean(click) &&
      press.time >= click.time &&
      press.time - click.time <= FOLLOW_MS &&
      Math.hypot(press.x - click.x, press.y - click.y) <= FOLLOW_PX
    );
  }

  // The keys of LingQ's Sentence View reader that land on a word: ArrowLeft and
  // ArrowRight step to the next word and b to the next new word, with any
  // modifier but Shift, and Shift+Space opens the selected word's popup. With
  // Auto LingQ creation on, landing on a new word saves it.
  function wordKey(event) {
    if (event.shiftKey) return event.key === " " || event.code === "Space";
    return ["ArrowLeft", "Left", "ArrowRight", "Right", "b"].includes(event.key);
  }

  // Whether a press stays away from LingQ: one aimed at the sentence's words
  // (a pointer press on the sentence, or a word key) while the text is hidden or
  // guarded just after it showed, or one that follows a click that moved the
  // page (followsMovingClick), wherever it lands. A press's start (pointerdown,
  // or a key's first keydown) decides for all of it, so its release, click, a
  // double click's dblclick, and a held key's repeats stay away too once the
  // text shows.
  function pressKept(start, { atWords, hidden, guarded, kept, following = false }) {
    const now = following || (atWords && (hidden || guarded));
    return start ? now : kept || now;
  }

  // What the companion does with a key while the sentence is hidden or just
  // shown. A word key LingQ would get (not typed into a field, and not in a
  // companion popover, which handles its own keys) is kept from LingQ. A plain
  // key's first press "reveal"s the sentence, and its other events are
  // "consume"d. A key held with Alt, Ctrl, or Meta is only "keep"t from LingQ, so
  // the browser still acts on it, as Alt+Left goes Back. kept: this key's press
  // began kept.
  function keyAction(event, { editable, popover, hidden, guarded, kept }) {
    const start = event.type === "keydown" && !event.repeat;
    const atWords = !editable && !popover && wordKey(event);
    if (!pressKept(start, { atWords, hidden, guarded, kept })) return null;
    if (event.altKey || event.ctrlKey || event.metaKey) return "keep";
    return start && hidden ? "reveal" : "consume";
  }

  // A Boundary Delay at a position (lesson and sentence) that started at a time
  // and runs out at started + wait.
  function boundaryDelayWait(at, reaction, started) {
    return {
      kind: "delay",
      at,
      action: reaction.action,
      started,
      until: started + reaction.wait * 1000,
    };
  }

  // A settings change during a Boundary Delay decides again from the new
  // settings, as if the boundary had been reached when the wait began. A
  // reaction that stays ends the wait. Any other keeps the wait's start with the
  // new action and length, so Off acts at once.
  function changedDelay(wait, reaction) {
    return ["next", "repeat"].includes(reaction.action)
      ? boundaryDelayWait(wait.at, reaction, wait.started)
      : null;
  }

  // What a Boundary Delay does when it runs out. It drops itself once its
  // sentence or lesson is no longer active, and becomes a Vocabulary Hold while
  // a selection is open.
  function delayEnd(wait, at, selectionOpen) {
    if (!at || wait.at !== at) return "drop";
    return selectionOpen ? "hold" : wait.action;
  }

  // Readiness is only announced. The other states ask the reader to wait or act.
  const COMPANION_STATUSES = Object.freeze({
    loading: { message: "Preparing video…", visible: true },
    ready: { message: "Video ready.", visible: false },
    paused: { message: "Playback paused. Press Play in the video to continue.", visible: true },
    failed: { message: "Video unavailable. Reload this page to retry.", visible: true },
    unsupported: { message: "This video isn’t supported in Sentence View.", visible: true },
  });

  function companionStatus(value) {
    return Object.hasOwn(COMPANION_STATUSES, value) ? COMPANION_STATUSES[value] : null;
  }

  // What a command to the video is settling into (synchronizing) after a
  // player report: false once nothing is, "play" or "pause" for a command on
  // its way, and "paused" for a pause the video has reported. inSegment: the
  // report is from inside the cued sentence's segment.
  // - A play inside the segment is the cued sentence playing, however it was
  //   started, so nothing is settling.
  // - A play anywhere else after a reported pause is the reader's own, from
  //   YouTube's player or LingQ's video button, as after the pause at a
  //   Sentence Boundary. Nothing is settling then either, so the reader
  //   follows the video (seekTarget). Before the pause is reported, such a
  //   play was already on its way when the pause was sent and changes nothing.
  // This rests on "pause" being set only with a pause sent to a playing
  // video, which reports PAUSED: a Sentence Boundary is reached only while
  // nothing is settling and the sentence plays. A pause the video never
  // reports, as at the video's own end, stays "pause".
  function synchronization(synchronizing, playerState, inSegment) {
    if (playerState === PLAYER_STATES.PLAYING) {
      return inSegment || synchronizing === "paused" ? false : synchronizing;
    }
    if (playerState === PLAYER_STATES.PAUSED && synchronizing === "pause") return "paused";
    return synchronizing;
  }

  // Only a play that settled paused asks the reader to press Play. The
  // companion's own Pause at a Sentence Boundary is expected.
  function playbackStatus(autoplayBlocked, synchronizing, playerState, ready) {
    if (
      autoplayBlocked ||
      (synchronizing === "play" &&
        [PLAYER_STATES.PAUSED, PLAYER_STATES.CUED].includes(playerState))
    ) {
      return "paused";
    }
    return ready ? "ready" : null;
  }

  function boundaryAction(mode, hasNext, selectionOpen = false) {
    if (selectionOpen) return "hold";
    if (playbackMode(mode) === "repeat") return "repeat";
    return mode === "continue" && hasNext ? "next" : "stay";
  }

  // LingQ reads a selected word aloud from a text-to-speech file.
  const WORD_AUDIO = /^https:\/\/(?:s3\.amazonaws\.com\/)?media\.lingq\.com\/resources\/tts\//;

  function wordAudio(src) {
    return typeof src === "string" && WORD_AUDIO.test(src);
  }

  // The video's volume while a word is read aloud over it.
  function duckedVolume(volume) {
    return Number.isFinite(volume) ? Math.round(volume * 0.3) : null;
  }

  // The action a wait at a Sentence Boundary releases into when it ends or is
  // cut short. A Boundary Delay keeps its action. A Vocabulary Hold and Listen
  // First's reveal run the Playback Mode's reaction. A selection that ends outside a wait, such as one
  // made while paused, never starts playback.
  function waitRelease(wait, at, mode, hasNext) {
    if (!wait || !at || wait.at !== at) return null;
    return wait.kind === "delay" ? wait.action : boundaryAction(mode, hasNext);
  }

  function boundaryEvent(armed, playerState, expectedPlayback = false) {
    if (expectedPlayback) return { armed: true, reached: false };
    if (armed && playerState === PLAYER_STATES.ENDED) {
      return { armed: false, reached: true };
    }
    return { armed, reached: false };
  }

  // LingQ shows the sentence a navigation asked for at once or soon after. One
  // asked for longer ago than this was ignored, and no longer counts as on its
  // way.
  const NAVIGATION_MS = 1000;

  // Where a navigation LingQ was asked for stands while LingQ still shows the
  // sentence it leaves (at): "pending" for NAVIGATION_MS, then "ignored".
  // null with no navigation, or once LingQ shows another sentence.
  // navigation: { from, asked }, the sentence it leaves and when.
  function navigationStanding(navigation, at, now) {
    if (!navigation || navigation.from !== at) return null;
    return now - navigation.asked <= NAVIGATION_MS ? "pending" : "ignored";
  }

  // What a Sentence Boundary does once the play of the sentence last cued
  // (cued, a lesson and sentence) reaches it. at is the sentence LingQ shows,
  // and navigation is null or a move LingQ was asked for.
  // - "react": the reader is still on that sentence, so the Playback Mode
  //   reacts.
  // - "drop": LingQ already shows another sentence, or none. The reaction
  //   would run against the sentence the reader moved to, and Continue would
  //   move on a second time, so nothing happens and the next sync cues what
  //   LingQ shows.
  // - "stay": LingQ still shows that sentence, but a navigation away from it
  //   is on its way. The navigation wins: the video only pauses until LingQ
  //   shows its sentence.
  function boundaryOutcome(cued, at, navigation, now) {
    if (at !== cued) return "drop";
    return navigationStanding(navigation, at, now) === "pending" ? "stay" : "react";
  }

  function shortcutAction(value) {
    // LingQ answers Space on a focused button or link by playing its lesson audio,
    // so only the letter keys yield to a focused control. The companion's own
    // Playback Mode menu handles every key itself.
    if (
      !value ||
      value.modified ||
      value.editable ||
      value.menu ||
      (value.interactive && value.key !== "Space")
    ) {
      return null;
    }

    const action = { Space: "toggle", N: "next", P: "previous", R: "replay" }[value.key];
    if (!action) return null;
    if (value.type === "keyup") return "consume";
    if (value.repeat) return value.key === "Space" ? "consume" : null;
    return action;
  }

  function claimShortcut(event, enabled, target) {
    if (!enabled) return null;
    const action = shortcutAction({
      key: event.code === "Space" ? "Space" : event.key.toUpperCase(),
      type: event.type,
      modified: event.altKey || event.ctrlKey || event.metaKey || event.shiftKey,
      repeat: event.repeat,
      ...target,
    });
    if (!action) return null;

    event.preventDefault();
    event.stopImmediatePropagation();
    return action;
  }

  function menuKey(event, index, count) {
    if (event.altKey || event.ctrlKey || event.metaKey) return null;
    switch (event.key) {
      case "ArrowDown":
        return { type: "focus", index: (index + 1) % count };
      case "ArrowUp":
        return { type: "focus", index: (index + count - 1) % count };
      case "Home":
        return { type: "focus", index: 0 };
      case "End":
        return { type: "focus", index: count - 1 };
      case "Enter":
      case " ":
        return event.repeat ? { type: "hold" } : { type: "choose", index };
      case "Escape":
        return { type: "close" };
      case "Tab":
        return { type: "leave" };
      default:
        return null;
    }
  }

  // A key on a Playback Mode or Settings button. Escape closes an open
  // popover. On a closed one outside Focus Mode it's kept from LingQ, which
  // would close the video; in Focus Mode it goes on to Focus Mode's Escape.
  function menuButtonKey(event, { open = false, focus = false } = {}) {
    if (event.altKey || event.ctrlKey || event.metaKey) return null;
    if (event.key === "Escape" && !open && focus) return null;
    if (event.key === "Escape" || event.key === " " || (event.key === "Enter" && event.repeat)) {
      return "consume";
    }
    return event.type === "keydown" && ["ArrowDown", "ArrowUp"].includes(event.key)
      ? "open"
      : null;
  }

  // Speed: the speed button cycles through these rates. The bridge accepts any
  // rate YouTube's embed offers, so a rate chosen in YouTube's own menu can be
  // set again after the player reloads.
  const PLAYBACK_RATES = [1, 0.75, 0.5];

  function nextPlaybackRate(rate) {
    const index = PLAYBACK_RATES.indexOf(rate);
    return index < 0 ? 1 : PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length];
  }

  function commandRate(value) {
    return Number.isFinite(value) && value >= 0.25 && value <= 2;
  }

  function reportedRate(value) {
    return Number.isFinite(value) && value > 0 && value <= 16;
  }

  // Focus Mode's layout for a window of width by height px, with rem the root
  // font size. From 1024px wide, where LingQ docks its word panel, it splits:
  // the video and controls on the left, and the sentence with its neighbors or
  // the word panel on the right, which keeps at least 24rem and grows to 40rem
  // (36% of the width). Narrower windows stack the video, the controls, the
  // sentence, and the neighbors or the word panel, with 26rem kept under the
  // controls for the sentence, its translation, and the panel. The video is as
  // large as its column allows and never shorter than 9rem; a window too short
  // for that floor scrolls.
  const FOCUS_SPLIT_WIDTH = 1024;

  function focusLayout(width, height, rem) {
    const split = width >= FOCUS_SPLIT_WIDTH;
    // The video's column: split, what the 2rem margins, the 3.5rem gap, and
    // the sentence's column leave; stacked, the width inside 1.5rem margins.
    const column = split
      ? width - 4 * rem - 3.5 * rem - Math.min(40 * rem, Math.max(24 * rem, width * 0.36))
      : Math.min(width - 3 * rem, 48 * rem);
    // Under the bar (5rem): split, a 1.5rem gap, the controls' two rows
    // (7.5rem), and 1.5rem at the foot; stacked, the controls' row (5rem) and
    // the 26rem kept for the sentence and what follows it.
    const room = height - (split ? 5 + 1.5 + 7.5 + 1.5 : 5 + 5 + 26) * rem;
    const videoHeight = Math.max(9 * rem, Math.min((column * 9) / 16, room));
    return {
      kind: split ? "split" : "stack",
      videoWidth: Math.round((videoHeight * 16) / 9),
      videoHeight: Math.round(videoHeight),
    };
  }

  // Whether Focus Mode shows LingQ's word panel in place of the Neighbor
  // Sentences. LingQ's floating card shows whenever LingQ opens it, unless
  // Escape put away a card it couldn't close (dismissed: the marks then). Its
  // docked panel keeps the last word it showed even with nothing selected, and
  // a click on that word shows it again without selecting it. So the docked
  // panel shows after a press on a word of the active sentence (pressed), or
  // for a selection there (marks: what is selected) that Escape didn't put away.
  function wordPanelOpen({ docked, floating, pressed, marks, dismissed }) {
    if (!docked) return floating && marks !== dismissed;
    return pressed || (Boolean(marks) && marks !== dismissed);
  }

  // What Escape does in Focus Mode. LingQ closes the video on any Escape that
  // reaches its document, so in Focus Mode none does. Escape puts away an open
  // word panel first ("close-panel"), then leaves Focus Mode ("exit"). A key
  // held from that exit, a repeat, a modified Escape, and one typed in a field
  // are only kept from LingQ ("consume"), and so is one pressed while
  // something of LingQ's, such as a dialog, covers Focus Mode (covered). kept:
  // this Escape's press left Focus Mode. Only keydown matters, because LingQ
  // acts on keydown.
  function focusEscape(event, { focus, panelOpen, editable, covered = false, kept }) {
    if (event.type !== "keydown" || event.key !== "Escape") return null;
    if (kept) return "consume";
    if (!focus) return null;
    if (
      event.repeat ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      editable ||
      covered
    ) {
      return "consume";
    }
    return panelOpen ? "close-panel" : "exit";
  }

  function validGeneration(value) {
    return Number.isSafeInteger(value) && value > 0;
  }

  function lifecycleAction(current, next) {
    return !current ||
      current.lessonKey !== next.lessonKey ||
      current.frame !== next.frame ||
      layoutAction(current, next) === "rebind"
      ? "bind"
      : "retain";
  }

  function layoutAction(current, next) {
    if (!current || current.modal !== next.modal) return "replace";
    return current.portal === next.portal &&
      current.reader === next.reader &&
      current.footer === next.footer
      ? "retain"
      : "rebind";
  }

  function validSegment(value) {
    return (
      value &&
      typeof value === "object" &&
      Object.keys(value).length === 2 &&
      Number.isFinite(value.start) &&
      Number.isFinite(value.end) &&
      value.start >= 0 &&
      value.end > value.start
    );
  }

  // A command to the player. The seek commands and retime take a segment, and
  // rate takes a playback rate. retime gives the playing segment new bounds
  // without moving the video, for a Timing Offset changed mid-sentence.
  const SEGMENT_COMMANDS = ["seek", "seek-play", "retime"];

  function bridgeCommand(type, generation, argument) {
    if (
      !validGeneration(generation) ||
      !["bind", "seek", "seek-play", "retime", "play", "pause", "rate"].includes(type)
    ) {
      return null;
    }
    const usesSegment = SEGMENT_COMMANDS.includes(type);
    if (usesSegment !== Boolean(validSegment(argument))) return null;
    if ((type === "rate") !== commandRate(argument)) return null;

    return {
      source: SOURCE,
      version: VERSION,
      direction: "to-player",
      type,
      generation,
      ...(usesSegment
        ? { segment: { start: argument.start, end: argument.end } }
        : {}),
      ...(type === "rate" ? { rate: argument } : {}),
    };
  }

  function parseBridgeCommand(value) {
    if (!value || typeof value !== "object") return null;

    const command = bridgeCommand(
      value.type,
      value.generation,
      value.type === "rate" ? value.rate : value.segment,
    );
    return command &&
      value.source === SOURCE &&
      value.version === VERSION &&
      value.direction === "to-player" &&
      Object.keys(value).length === Object.keys(command).length
      ? command
      : null;
  }

  function bridgeEvent(type, generation, detail) {
    const reasons = [
      "player-unavailable",
      "youtube-api-timeout",
      "invalid-video",
      "player-error",
    ];
    if (
      !validGeneration(generation) ||
      !["ready", "state", "blocked", "error", "rate", "duration"].includes(type)
    ) {
      return null;
    }
    if (
      type === "duration" &&
      (!detail ||
        typeof detail !== "object" ||
        Object.keys(detail).length !== 1 ||
        !Number.isFinite(detail.duration) ||
        detail.duration <= 0)
    ) {
      return null;
    }
    if (
      type === "rate" &&
      (!detail ||
        typeof detail !== "object" ||
        Object.keys(detail).length !== 1 ||
        !reportedRate(detail.rate))
    ) {
      return null;
    }
    if (
      type === "error" &&
      (!detail ||
        typeof detail !== "object" ||
        Object.keys(detail).length !== 1 ||
        !reasons.includes(detail.reason))
    ) {
      return null;
    }
    if (
      type === "state" &&
      (!detail ||
        typeof detail !== "object" ||
        Object.keys(detail).length !== 2 ||
        !Object.values(PLAYER_STATES).includes(detail.state) ||
        !Number.isFinite(detail.currentTime) ||
        detail.currentTime < 0)
    ) {
      return null;
    }

    return {
      source: SOURCE,
      version: VERSION,
      direction: "from-player",
      type,
      generation,
      ...(type === "error"
        ? { detail: { reason: detail.reason } }
        : type === "state"
          ? { detail: { state: detail.state, currentTime: detail.currentTime } }
          : type === "rate"
            ? { detail: { rate: detail.rate } }
            : type === "duration"
              ? { detail: { duration: detail.duration } }
              : {}),
    };
  }

  function parseBridgeEvent(value, expectedGeneration) {
    if (!value || typeof value !== "object") return null;

    const event = bridgeEvent(value.type, value.generation, value.detail);
    return event &&
      value.source === SOURCE &&
      value.version === VERSION &&
      value.direction === "from-player" &&
      value.generation === expectedGeneration &&
      Object.keys(value).length === Object.keys(event).length
      ? event
      : null;
  }

  return Object.freeze({
    PLAYER_STATES,
    activeSegment,
    adjacentSentence,
    bridgeCommand,
    bridgeEvent,
    LEGACY_MODE_KEY,
    SETTINGS_KEY,
    TIMING_KEY,
    boundaryAction,
    boundaryDelay,
    boundaryDelayWait,
    boundaryEvent,
    boundaryOutcome,
    boundaryReaction,
    changedDelay,
    claimShortcut,
    companionSettings,
    companionStatus,
    continuedSegment,
    cueCommand,
    delayEnd,
    duckedVolume,
    explicitPlayback,
    focusEscape,
    focusLayout,
    followsMovingClick,
    initialCue,
    keyAction,
    layoutAction,
    lifecycleAction,
    menuButtonKey,
    menuKey,
    neighborAction,
    neighborCount,
    neighborSentences,
    neighborVideoHeight,
    navigationStanding,
    nextPlaybackRate,
    offsetSegment,
    parseBridgeCommand,
    parseBridgeEvent,
    playbackMode,
    playbackStatus,
    playbackUnanswered,
    pressKept,
    readerLesson,
    readingSeconds,
    savedTiming,
    segmentTransition,
    seekTarget,
    sentenceAtTime,
    sentenceResponse,
    sentenceShown,
    sentenceVisibility,
    shortcutAction,
    showsNeighbors,
    storedSettings,
    storedTiming,
    synchronization,
    timingOffset,
    timingText,
    toggleCommand,
    videoPaused,
    waitRelease,
    wordAudio,
    wordPanelOpen,
    wordKey,
    youtubeEmbedId,
  });
});
