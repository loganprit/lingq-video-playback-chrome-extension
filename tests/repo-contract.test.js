// Rules that agent docs state and code can hold: the product scope, the
// design rules in DESIGN.md that CSS can show, CONTEXT.md's rejected terms,
// and the docs' own paths. The checks live in repo-rules.js; each runs here on
// the real files and on broken copies, so a check that stops catching its
// break fails too.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const core = require("../src/core.js");
const rules = require("./repo-rules.js");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const exists = (file) => fs.existsSync(path.join(root, file));

const styles = read("src/styles.css");
const content = read("src/content.js");
const readme = read("README.md");
const scripts = Object.fromEntries(
  ["src/content.js", "src/core.js", "src/player-bridge.js"].map((file) => [file, read(file)]),
);

// The check fails on its own assertion, not on some other error.
const breaks = (check, message) => assert.throws(check, assert.AssertionError, message);

// A copy of styles.css with one replacement, which must apply.
function stylesWith(from, to) {
  assert.ok(styles.includes(from), `styles.css no longer contains ${from}`);
  return styles.replace(from, to);
}

// Product scope: no build step, no runtime packages, no telemetry, no
// accounts, no remote configuration, LingQ pages only.
test("the manifest asks for storage only and runs only on LingQ", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["storage"]);
  for (const key of [
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
    "background",
    "externally_connectable",
    "web_accessible_resources",
  ]) {
    assert.equal(manifest[key], undefined, `manifest.${key} widens the extension's reach`);
  }
  for (const script of manifest.content_scripts) {
    assert.deepEqual(script.matches, ["https://www.lingq.com/*"]);
    for (const file of [...(script.js ?? []), ...(script.css ?? [])]) {
      assert.ok(exists(file), `${file} is missing`);
    }
  }
  const main = manifest.content_scripts.find((script) => script.world === "MAIN");
  assert.deepEqual(main.js, ["src/core.js", "src/player-bridge.js"]);
});

test("the extension loads unpacked with no build step or packages", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.scripts.build, undefined);
});

test("the CSS reader splits selector lists outside :is() and :has()", () => {
  const selectors = rules.cssRules(styles).flatMap((rule) => rule.selectors);
  assert.ok(selectors.includes(".lspc-reader .sentence-text .loadedContent:has(> .lspc-neighbors:not([hidden]))"));
  assert.ok(selectors.includes("#lesson-reader.lspc-focus .reader-component > :is(.nav--left, .nav--right)"));
  assert.ok(selectors.includes("#lesson-reader.lspc-focus-split .sentence-text :is(.reader-container-wrapper, .sentence)"));
  assert.ok(!selectors.some((selector) => /^\.nav--right\)|^\.sentence\)/.test(selector)));
});

// Design: inherit LingQ's type; no gradients or blur.
test("styles inherit LingQ's fonts and add no gradients or blur", () => {
  rules.checkFonts(styles);
  rules.checkNoGradientOrBlur(styles);
});

test("the font and gradient checks catch their breaks and ignore comments", () => {
  breaks(() => rules.checkFonts(`${styles}\n.lspc-x { font-family: Georgia; }`));
  breaks(() => rules.checkFonts(`${styles}\n.lspc-x { font: 600 1rem serif !important; }`));
  assert.doesNotThrow(() => rules.checkFonts(`${styles}\n.lspc-x { font-family: inherit !important; }`));
  breaks(() => rules.checkNoGradientOrBlur(`${styles}\n.lspc-x { background: LINEAR-GRADIENT(red, blue); }`));
  breaks(() => rules.checkNoGradientOrBlur(`${styles}\n.lspc-x { filter: opacity(0.5) blur(2px); }`));
  breaks(() => rules.checkNoGradientOrBlur(`${styles}\n.lspc-x { backdrop-filter: saturate(2); }`));
  assert.doesNotThrow(() =>
    rules.checkNoGradientOrBlur(`${styles}\n/* never a linear-gradient() or blur() here */`),
  );
});

// Design, the One Accent Rule: Playback Violet marks only the selected choice
// in the Playback Mode menu and the settings panel.
test("Playback Violet marks only the selected choice", () => {
  rules.checkOneAccent(styles);
});

test("the One Accent check catches each bypass", () => {
  const broken = {
    "another hex accent": `${styles}\n.lspc-item:hover { color: #7c3aed; }`,
    "an rgb() accent": `${styles}\n.lspc-item:hover { color: rgb(92 92 224); }`,
    "a named color": `${styles}\n.lspc-item:hover { color: rebeccapurple; }`,
    "an hsl() accent": `${styles}\n.lspc-item:hover { border-color: hsl(240 70% 62%); }`,
    "the accent var with a fallback": `${styles}\n.lspc-item { color: var(--lspc-accent, Canvas); }`,
    "the accent through another property": `${styles}\n.lspc-controls { --lspc-mark: var(--lspc-accent); }`,
    "the accent var with spaces": `${styles}\n.lspc-item { color: var( --lspc-accent ); }`,
    "the accent on a :not(selected) state": `${styles}\n.lspc-menu-item:not([aria-checked="true"]) { color: var(--lspc-accent); }`,
    "a shown check outside the selected state": `${styles}\n.lspc-check.force-show { visibility: visible; }`,
    "a shown check under :not(selected)": `${styles}\n.lspc-menu-item:not([aria-checked="true"]) .lspc-check { visibility: visible; }`,
    "a shown check on an :is() hover branch": `${styles}\n.lspc-menu-item:is([aria-checked="true"], :hover) .lspc-check { visibility: visible; }`,
    "a shown check on a :where() hover branch": `${styles}\n.lspc-menu-item:where(:hover, [aria-checked="true"]) .lspc-check { visibility: visible; }`,
    "a shown check on a nested :is() branch": `${styles}\n.lspc-menu-item:is(:is([aria-checked="true"], :focus-visible)) .lspc-check { visibility: visible; }`,
    "a shown check on a :has() list branch": `${styles}\n.lspc-choice:has(.lspc-choice-input:checked, :hover) .lspc-check { visibility: visible; }`,
    "the accent on an :is() hover branch": `${styles}\n.lspc-menu-item:is([aria-checked="true"], :hover) { color: var(--lspc-accent); }`,
    "violet in a footer item": stylesWith("  min-width: 64px;\n", "  min-width: 64px;\n  color: #5c5ce0;\n"),
  };
  for (const [name, css] of Object.entries(broken)) {
    breaks(() => rules.checkOneAccent(css), name);
  }
  const selectedOnly = `${styles}\n.lspc-popover :is(.lspc-menu-item[aria-checked="true"], .lspc-choice:has(:checked)) .lspc-check { visibility: visible; }`;
  assert.doesNotThrow(() => rules.checkOneAccent(selectedOnly));
});

test("selector branches expand :is(), :where(), and :has() lists", () => {
  assert.deepEqual(rules.branches(".a:is(.b, :where(.c, .d)) .e"), [".a:is(.b) .e", ".a:is(:where(.c)) .e", ".a:is(:where(.d)) .e"]);
  assert.deepEqual(rules.branches(".a:has(> .b, .c)"), [".a:has(> .b)", ".a:has(.c)"]);
  assert.deepEqual(rules.branches(".a:not(.b, .c)"), [".a:not(.b, .c)"]);
});

// Design, theme: LingQ keeps is-light-theme set in its dark theme, so dark
// styles must key on theme-luminosity-dark.
test("dark styles key on theme-luminosity-dark, never is-light-theme", () => {
  rules.checkDarkTheme(styles, scripts);
});

test("the dark theme check catches is-light-theme and accepts other dark selectors", () => {
  breaks(() => rules.checkDarkTheme(`${styles}\n.is-light-theme .lspc-item { color: CanvasText; }`, {}));
  breaks(() => rules.checkDarkTheme(styles, { "x.js": 'document.body.classList.contains("is-light-theme")' }));
  breaks(() => rules.checkDarkTheme(stylesWith("  color-scheme: dark;\n", ""), {}));
  assert.doesNotThrow(() => rules.checkDarkTheme(`${styles}\n/* LingQ keeps is-light-theme in dark */`, {}));
  assert.doesNotThrow(() => rules.checkDarkTheme(styles, { "x.js": "// never key on is-light-theme\n" }));
  const body = stylesWith(".theme-luminosity-dark .lspc-controls,", "body.theme-luminosity-dark .lspc-controls,");
  assert.doesNotThrow(() => rules.checkDarkTheme(body, {}));
});

// Design: 44px targets, and no motion under prefers-reduced-motion.
test("footer items, menu options, and Exit Focus keep 44px targets; popovers respect reduced motion", () => {
  rules.checkTargets(styles);
});

test("the target check reads every matching rule", () => {
  breaks(() => rules.checkTargets(`${styles}\n.lspc-item { min-height: 20px; }`));
  breaks(() => rules.checkTargets(`${styles}\n@container (width < 37rem) { .lspc-item { min-width: 30px; } }`));
  breaks(() => rules.checkTargets(`${styles}\n.lspc-choices .lspc-menu-item { min-height: 2rem; }`));
  breaks(() => rules.checkTargets(`${styles}\n.lspc-focus-bar .lspc-focus-exit { min-height: auto; }`));
  breaks(() => rules.checkTargets(`${styles}\n.lspc-item { block-size: 24px; }`));
  breaks(() => rules.checkTargets(`${styles}\n.lspc-menu-item { min-block-size: 24px; }`));
  breaks(() => rules.checkTargets(`${styles}\n.lspc-focus-exit { inline-size: 24px; }`));
  breaks(() => rules.checkTargets(`${styles}\n.lspc-item { max-inline-size: 30px; }`));
  breaks(() => rules.checkTargets(`${styles}\n:is(.lspc-item, .lspc-x) { min-block-size: 1rem; }`));
  breaks(() => rules.checkTargets(stylesWith("    animation: none;\n", "")));
});

test("the reduced-motion check follows the cascade", () => {
  const motion = (css) => () => rules.checkTargets(`${styles}\n${css}`);
  breaks(motion(".lspc-popover { animation: lspc-pop 120ms ease-out; }"), "a later rule restores the animation");
  breaks(motion(".lspc-popover { animation-name: lspc-pop; }"), "a later longhand restores it");
  breaks(motion("#lesson-reader .lspc-popover { animation: lspc-pop 1s; }"), "a more specific rule beats it");
  breaks(motion(".lspc-popover { animation: lspc-pop 1s !important; }"), "an !important rule beats it");
  breaks(motion("@media (prefers-reduced-motion: reduce) { .lspc-popover { animation: lspc-pop 1s; } }"));
  breaks(motion(".lspc-popover { transition: opacity 200ms; }"), "a transition has no reduced-motion stop");
  assert.doesNotThrow(motion("@media (prefers-reduced-motion: no-preference) { .lspc-popover { transition: opacity 200ms; } }"));
  assert.doesNotThrow(motion(".lspc-x .lspc-popover { animation: none; }"));
  assert.doesNotThrow(() =>
    rules.checkTargets(stylesWith("  .lspc-popover {\n    animation: none;", "  #lesson-reader .lspc-popover {\n    animation: none;") +
      "\n#lesson-reader.lspc-focus .lspc-popover { animation: lspc-pop 1s; }\n@media (prefers-reduced-motion: reduce) { #lesson-reader.lspc-focus .lspc-popover { animation: none; } }"),
  );
});

// The page shortcuts are listed in three places: core, the menu, and the
// README. The check compares the three with each other, not with a fixed list.
test("the menu and README list exactly the shortcuts core handles", () => {
  assert.ok(rules.handledShortcuts(core).length > 0);
  rules.checkShortcuts(core, content, readme);
});

// Standalone fixtures, so the check's own tests don't depend on how the real
// files are written.
const fakeCore = (keys) => ({
  claimShortcut: (event) => {
    const key = event.code === "Space" ? "Space" : event.key.toUpperCase();
    return !event.shiftKey && keys.includes(key) ? "action" : null;
  },
});
const fakeMenu = (literal) => `const x = 1;\nconst SHORTCUTS = ${literal};\nfunction later() {}\n`;
const fakeReadme = (keys) =>
  `# App\n\n## Keyboard shortcuts\n\n| Key | Action |\n| --- | --- |\n${keys.map((key) => `| \`${key}\` | Do it |`).join("\n")}\n\nProse.\n\n## Next\n\n| \`Q\` | not a shortcut |\n`;

test("the shortcut check compares the three lists, in any formatting", () => {
  const keys = ["Space", "P", "J", "N"];
  const menu = fakeMenu('[\n  [["Space"], "play/pause"],\n  [["P", "J", "N"], "prev/next"],\n]');
  rules.checkShortcuts(fakeCore(keys), menu, fakeReadme(keys));
  const reformatted = fakeMenu("[ [ [ 'Space' ], 'play/pause' ], // the toggle\n[['P','J', `N`],'prev/next'], ]");
  assert.doesNotThrow(() => rules.checkShortcuts(fakeCore(keys), reformatted, fakeReadme(keys)));
  breaks(() => rules.checkShortcuts(fakeCore(keys), fakeMenu('[[["Space"], "x"], [["P", "N"], "y"]]'), fakeReadme(keys)), "menu misses a key");
  breaks(() => rules.checkShortcuts(fakeCore([...keys, "/"]), menu, fakeReadme(keys)), "core takes an extra key");
  breaks(() => rules.checkShortcuts(fakeCore(keys), menu, fakeReadme(["Space", "P", "N"])), "README misses a key");
  breaks(() => rules.checkShortcuts(fakeCore(keys), menu, fakeReadme(keys).replace("| `J` |", "| J |")), "README key not in code");
  breaks(() => rules.checkShortcuts(fakeCore([]), fakeMenu("[]"), fakeReadme([])), "no shortcuts at all");
});

// CONTEXT.md's avoided synonyms stay out of the UI text and the README.
test("UI text and the README avoid the glossary's rejected terms", () => {
  rules.checkRejectedTerms(scripts, styles, readme);
});

test("the rejected-terms check reads all UI text and skips comments and DOM names", () => {
  const ui = (source) => () => rules.checkRejectedTerms({ "x.js": source }, styles, readme);
  breaks(ui('label.textContent = "Autoplay";'));
  breaks(ui('label.textContent = "autoplay";'));
  breaks(ui('button.setAttribute("aria-label", "fullscreen");'));
  breaks(ui('const modes = [{ name: "autoplay" }];'));
  breaks(ui('el.dataset.mode = "x"; label.innerText = "fullscreen";'));
  breaks(ui('show("autoplay");'));
  breaks(ui("label.textContent = `Next\n  in fullscreen`;"));
  breaks(ui("label.textContent = `${count} s, then the Pause button`;"));
  breaks(() =>
    rules.checkRejectedTerms({}, `${styles}\n.lspc-x::after { content: "Autoplay is on"; }`, readme),
  );
  breaks(() => rules.checkRejectedTerms({}, styles, `${readme}\nUse intensive listening.`));
  assert.doesNotThrow(ui("// Don't call it autoplay\n/* or fullscreen */ const a = 1 / 2; const b = /autoplay/.test(x);"));
  assert.doesNotThrow(ui('iframe.setAttribute("allow", "autoplay; fullscreen"); el.requestFullscreen(); x.autoplay = "autoplay";'));
  assert.doesNotThrow(
    ui(
      'iframe.allow = "autoplay; fullscreen"; el.dataset.mode = "autoplay"; el.classList.toggle("fullscreen", on);' +
        ' document.addEventListener("fullscreenchange", f); if (event.type !== "fullscreenchange") return;' +
        ' html = `<iframe allow="autoplay; fullscreen"></iframe>`;',
    ),
  );
});

// Claude Code reads CLAUDE.md, which must import AGENTS.md.
test("CLAUDE.md exists and imports AGENTS.md", () => {
  rules.checkClaudeImport(exists("CLAUDE.md") ? read("CLAUDE.md") : null);
});

test("the CLAUDE.md check catches a missing, empty, or code-only import", () => {
  breaks(() => rules.checkClaudeImport(null));
  breaks(() => rules.checkClaudeImport(""));
  breaks(() => rules.checkClaudeImport("See `@AGENTS.md`.\n"));
  breaks(() => rules.checkClaudeImport("```\n@AGENTS.md\n```\n"));
  breaks(() => rules.checkClaudeImport("@AGENTS.md.bak\n"));
  assert.doesNotThrow(() => rules.checkClaudeImport("# Notes\n\n@AGENTS.md\n"));
});

// Every relative link in the docs, every repo path AGENTS.md and docs/agents
// name, and every @import in AGENTS.md and CLAUDE.md must exist.
const docFiles = ["AGENTS.md", "CLAUDE.md", "README.md", "CONTEXT.md", "DESIGN.md", "PRODUCT.md"]
  .concat(fs.readdirSync(path.join(root, "docs/agents")).map((file) => `docs/agents/${file}`))
  .filter(exists);

test("doc links, named repo paths, and imports exist", () => {
  rules.checkDocPaths(Object.fromEntries(docFiles.map((doc) => [doc, read(doc)])), exists, path.posix.dirname);
});

test("the doc path check catches a missing import and a missing path", () => {
  const check = (docs) => () => rules.checkDocPaths(docs, exists, path.posix.dirname);
  breaks(check({ "CLAUDE.md": "@AGENTS.md\n@MISSING.md\n" }));
  breaks(check({ "CLAUDE.md": "See @docs/agents/missing.md first." }));
  breaks(check({ "AGENTS.md": "Read `docs/agents/missing.md`." }));
  breaks(check({ "README.md": "[gone](PLAN.md)" }));
  assert.doesNotThrow(check({ "AGENTS.md": "Assign with `gh issue edit 1 --add-assignee @me`." }));
});

// Impeccable reads DESIGN.md's front matter and PRODUCT.md's schema marker;
// without them every design check silently turns off.
test("DESIGN.md and PRODUCT.md keep what Impeccable reads", () => {
  const design = read("DESIGN.md");
  assert.match(design, /^---\nname: .+\n[\s\S]*?\ncolors:\n[\s\S]*?\n---\n/);
  for (const token of ["#5c5ce0", "#8f8ff0", "#2d3238", "#e8eaed"]) {
    assert.ok(design.includes(token), `DESIGN.md lost ${token}`);
    assert.ok(styles.toLowerCase().includes(token), `styles.css no longer uses DESIGN.md's ${token}`);
  }
  assert.match(read("PRODUCT.md"), /<!-- impeccable:product-schema 1 -->/);
});
