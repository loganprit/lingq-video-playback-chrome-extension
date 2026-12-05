// Checks for rules that used to live only in agent docs (the former PLAN.md,
// PRODUCT.md and DESIGN.md, plus CONTEXT.md). Each test names the rule it holds.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const core = require("../src/core.js");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const exists = (file) => fs.existsSync(path.join(root, file));

// A small CSS reader: every style rule with its selector list, body, and the
// at-rules it sits inside. Enough for styles.css, which has no strings with braces.
function cssRules(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const stack = [];
  let start = 0;
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    if (char === "{") {
      stack.push({ prelude: css.slice(start, index).trim(), bodyStart: index + 1 });
      start = index + 1;
    } else if (char === "}") {
      const open = stack.pop();
      if (!open.prelude.startsWith("@")) {
        rules.push({
          selectors: open.prelude.split(",").map((selector) => selector.trim()),
          body: css.slice(open.bodyStart, index),
          within: stack.map((parent) => parent.prelude),
        });
      }
      start = index + 1;
    } else if (char === ";" && stack.length === 0) {
      start = index + 1;
    }
  }
  return rules;
}

const styles = read("src/styles.css");
const rules = cssRules(styles);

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

// Design: inherit LingQ's type; no gradients, blur, or new fonts.
test("styles inherit LingQ's fonts and add no gradients or blur", () => {
  for (const rule of rules) {
    for (const declaration of rule.body.split(";")) {
      const [property, ...rest] = declaration.split(":");
      const name = property.trim();
      const value = rest.join(":").trim();
      if (name === "font-family" || name === "font") {
        assert.equal(value, "inherit", `${rule.selectors.join(", ")} sets ${name}: ${value}`);
      }
    }
  }
  assert.doesNotMatch(styles, /gradient\(/);
  assert.doesNotMatch(styles, /backdrop-filter|filter:\s*blur/);
});

// Design, the One Accent Rule: Playback Violet marks only the selected choice
// in the Playback Mode menu and the settings panel.
test("Playback Violet marks only the selected choice", () => {
  const violet = /#5c5ce0|#8f8ff0/gi;
  for (const rule of rules) {
    if (!violet.test(rule.body)) continue;
    violet.lastIndex = 0;
    for (const declaration of rule.body.split(";")) {
      if (violet.test(declaration)) {
        assert.match(declaration.trim(), /^--lspc-accent:/, `violet outside --lspc-accent in ${rule.selectors}`);
      }
      violet.lastIndex = 0;
    }
  }
  const selected = /\[aria-checked="true"\]|:checked/;
  const accentRules = rules.filter((rule) => rule.body.includes("var(--lspc-accent)"));
  assert.ok(accentRules.length > 0);
  for (const rule of accentRules) {
    for (const selector of rule.selectors) {
      if (selected.test(selector)) continue;
      // A mark hidden at rest, such as the check, may carry the accent if only
      // a selected state shows it.
      assert.match(rule.body, /visibility:\s*hidden/, `${selector} uses Playback Violet without a selected state`);
      const shows = rules.filter(
        (other) =>
          /visibility:\s*visible/.test(other.body) &&
          other.selectors.some((candidate) => candidate.endsWith(` ${selector}`)),
      );
      assert.ok(shows.length > 0, `nothing shows ${selector}`);
      for (const other of shows) {
        for (const candidate of other.selectors) {
          assert.match(candidate, selected, `${candidate} shows Playback Violet without a selected state`);
        }
      }
    }
  }
});

// Design, theme: LingQ keeps is-light-theme set in its dark theme, so dark
// styles must key on theme-luminosity-dark.
test("dark styles key on theme-luminosity-dark, never is-light-theme", () => {
  for (const file of ["src/styles.css", "src/content.js", "src/core.js"]) {
    assert.doesNotMatch(read(file), /is-light-theme/, file);
  }
  const dark = rules.filter((rule) =>
    rule.selectors.some((selector) => selector.startsWith(".theme-luminosity-dark .lspc-controls")),
  );
  assert.ok(dark.some((rule) => /--lspc-accent:/.test(rule.body)));
  assert.ok(dark.some((rule) => /color-scheme:\s*dark/.test(rule.body)));
});

// Design: 44px targets, and no motion under prefers-reduced-motion.
test("footer items keep 44px targets and popovers respect reduced motion", () => {
  const item = rules.find((rule) => rule.selectors.includes(".lspc-item") && rule.within.length === 0);
  assert.match(item.body, /min-height:\s*44px/);
  const reduced = rules.filter((rule) =>
    rule.within.some((prelude) => /prefers-reduced-motion:\s*reduce/.test(prelude)),
  );
  assert.ok(reduced.some((rule) => rule.selectors.includes(".lspc-popover") && /animation:\s*none/.test(rule.body)));
});

// The page shortcuts are listed in three places: core, the menu, and the README.
test("the menu and README list exactly the shortcuts core handles", () => {
  const keys = ["Space", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  const handled = keys.filter((key) => core.shortcutAction({ key, type: "keydown" }));
  const menu = read("src/content.js").match(/const SHORTCUTS = \[([\s\S]*?)\n {2}\];/)[1];
  const listed = [...menu.matchAll(/\[\[([^\]]*)\]/g)]
    .flatMap((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((key) => key[1]));
  assert.deepEqual([...listed].sort(), [...handled].sort());

  const section = read("README.md").split(/^## Keyboard shortcuts$/m)[1].split(/^## /m)[0];
  const documented = [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
  assert.deepEqual([...documented].sort(), [...handled].sort());
});

// CONTEXT.md's avoided synonyms stay out of the UI text and the README.
test("UI text and the README avoid the glossary's rejected terms", () => {
  const avoided = /\b(autoplay|fullscreen|intensive listening|pause on interaction|pause button)\b/i;
  const strings = [...read("src/content.js").matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)].map((match) => match[2]);
  for (const text of strings) assert.doesNotMatch(text, avoided, text);
  assert.doesNotMatch(read("README.md"), avoided);
});

// Every relative link in the docs, and every repo path AGENTS.md and
// docs/agents name, must exist.
test("doc links and named repo paths exist", () => {
  const docs = ["AGENTS.md", "CLAUDE.md", "README.md", "CONTEXT.md"]
    .concat(
      exists("docs/agents")
        ? fs.readdirSync(path.join(root, "docs/agents")).map((file) => `docs/agents/${file}`)
        : [],
    )
    .filter(exists);
  for (const doc of docs) {
    const text = read(doc);
    for (const [, target] of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      assert.ok(exists(path.join(path.dirname(doc), target)), `${doc} links to missing ${target}`);
    }
    if (doc === "AGENTS.md" || doc === "CLAUDE.md" || doc.startsWith("docs/agents/")) {
      for (const [, named] of text.matchAll(/`((?:[\w.-]+\/)*[\w-]+\.(?:md|js|json|css))`/g)) {
        assert.ok(exists(named), `${doc} names missing ${named}`);
      }
    }
  }
});
