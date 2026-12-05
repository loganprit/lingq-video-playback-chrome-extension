// The repo's contract rules as functions of source text, so
// repo-contract.test.js can run each one on the real files and on broken
// copies. Each throws an AssertionError naming what broke.
const assert = require("node:assert/strict");
const vm = require("node:vm");

// ---------------------------------------------------------------- CSS

// Removes comments, leaving strings intact.
function stripCssComments(source) {
  let out = "";
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '"' || char === "'") {
      const end = stringEnd(source, i);
      out += source.slice(i, end);
      i = end - 1;
    } else if (char === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 1;
      out += " ";
    } else {
      out += char;
    }
  }
  return out;
}

function stringEnd(source, start) {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length && source[i] !== quote) i += source[i] === "\\" ? 2 : 1;
  return i + 1;
}

// Splits on a separator outside parentheses, brackets, and strings.
function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' || char === "'") i = stringEnd(text, i) - 1;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

// Every style rule: its selectors, declarations, and enclosing at-rules.
function cssRules(source) {
  const css = stripCssComments(source);
  const rules = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < css.length; i += 1) {
    const char = css[i];
    if (char === '"' || char === "'") {
      i = stringEnd(css, i) - 1;
    } else if (char === "{") {
      stack.push({ prelude: css.slice(start, i).trim(), bodyStart: i + 1 });
      start = i + 1;
    } else if (char === "}") {
      const open = stack.pop();
      const within = stack.map((parent) => parent.prelude);
      if (!open.prelude.startsWith("@") && !within.some((p) => /^@(-\w+-)?keyframes/i.test(p))) {
        const body = css.slice(open.bodyStart, i);
        rules.push({
          selectors: splitTop(open.prelude, ",").map((s) => s.trim()).filter(Boolean),
          declarations: declarations(body),
          within,
        });
      }
      start = i + 1;
    } else if (char === ";" && stack.length === 0) {
      start = i + 1;
    }
  }
  return rules;
}

function declarations(body) {
  return splitTop(body, ";")
    .map((text) => {
      const colon = text.indexOf(":");
      if (colon === -1) return null;
      let value = text.slice(colon + 1).trim();
      const important = /!\s*important\s*$/i.test(value);
      value = value.replace(/!\s*important\s*$/i, "").trim();
      return { property: text.slice(0, colon).trim().toLowerCase(), value, important };
    })
    .filter(Boolean);
}

const describe = (rule) => rule.selectors.join(", ");

// The selector's last compound, after its last combinator.
function lastCompound(selector) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const char = selector[i];
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (depth === 0 && /[\s>+~]/.test(char)) {
      parts.push(selector.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selector.slice(start));
  return parts.filter((part) => part.trim()).at(-1) ?? "";
}

// The selector with every :not(...) removed, parentheses respected.
function withoutNot(selector) {
  let out = "";
  for (let i = 0; i < selector.length; i += 1) {
    if (/^:not\(/i.test(selector.slice(i, i + 5))) {
      let depth = 0;
      let j = i + 4;
      for (; j < selector.length; j += 1) {
        if (selector[j] === "(") depth += 1;
        else if (selector[j] === ")" && --depth === 0) break;
      }
      i = j;
    } else {
      out += selector[i];
    }
  }
  return out;
}

const hasClass = (compound, name) => new RegExp(`\\.${name}(?![\\w-])`).test(compound);

// Design: inherit LingQ's type.
function checkFonts(css) {
  for (const rule of cssRules(css)) {
    for (const { property, value } of rule.declarations) {
      if (property === "font-family" || property === "font") {
        assert.equal(value.toLowerCase(), "inherit", `${describe(rule)} sets ${property}: ${value}`);
      }
    }
  }
}

// Design: no gradients or blur, in any case or inside any filter.
function checkNoGradientOrBlur(css) {
  for (const rule of cssRules(css)) {
    for (const { property, value } of rule.declarations) {
      assert.doesNotMatch(value, /gradient\s*\(/i, `${describe(rule)} uses a gradient`);
      assert.doesNotMatch(property, /backdrop-filter/, `${describe(rule)} uses backdrop-filter`);
      assert.doesNotMatch(value, /\bblur\s*\(/i, `${describe(rule)} uses blur`);
    }
  }
}

// Properties whose values can paint a color.
const COLOR_PROPERTY =
  /^(--.*|color|background(-color)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|stroke|fill|(box|text)-shadow|caret-color|accent-color|text-decoration(-color)?|column-rule(-color)?|-webkit-text-fill-color|-webkit-text-stroke(-color)?)$/;
// Keywords a color property may hold. Anything else, such as a named color, fails.
const COLOR_KEYWORDS = new Set(
  [
    "transparent", "currentcolor", "canvas", "canvastext", "highlight", "highlighttext",
    "inherit", "initial", "unset", "revert", "none", "auto", "inset",
    "solid", "dashed", "dotted", "double", "hidden", "in", "srgb", "srgb-linear", "oklab", "oklch",
    "dark", "light", "normal", "nowrap", "ease-out", "ease-in", "ease", "linear",
  ],
);

// Chroma, 0–255, of a color literal; Infinity when it isn't plain sRGB.
function chroma(literal) {
  let rgb;
  const hex = literal.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    const digits = hex[1].length <= 4 ? [...hex[1]].map((d) => d + d) : hex[1].match(/../g);
    rgb = digits.slice(0, 3).map((pair) => parseInt(pair, 16));
  } else {
    const fn = literal.match(/^rgba?\(([^)]*)\)$/i);
    if (!fn) return Infinity;
    rgb = fn[1]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .slice(0, 3)
      .map((part) => (part.endsWith("%") ? (parseFloat(part) * 255) / 100 : parseFloat(part)));
    if (rgb.length < 3 || rgb.some(Number.isNaN)) return Infinity;
  }
  return Math.max(...rgb) - Math.min(...rgb);
}

const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi;
const ACCENT_USE = /var\(\s*--lspc-accent\b/i;
const SELECTED = /\[\s*aria-checked\s*=\s*(["']?)true\1\s*\]|:checked\b/i;

// Design, the One Accent Rule: neutrals everywhere, Playback Violet only in
// --lspc-accent, and --lspc-accent only on the selected choice in the
// Playback Mode menu and the settings panel.
function checkOneAccent(css) {
  const rules = cssRules(css);
  for (const rule of rules) {
    for (const { property, value } of rule.declarations) {
      for (const [literal] of value.matchAll(COLOR_LITERAL)) {
        const limit = property === "--lspc-accent" ? Infinity : property === "--lspc-elevation" ? 40 : 16;
        assert.ok(chroma(literal) <= limit, `${describe(rule)} paints ${literal} in ${property}`);
      }
      if (COLOR_PROPERTY.test(property) && property !== "--lspc-accent") {
        const bare = value.replace(COLOR_LITERAL, " ").replace(/"[^"]*"|'[^']*'/g, " ");
        for (const [word] of bare.matchAll(/(?<![\w#.-])[a-z][a-z-]*(?![\w(-])/gi)) {
          assert.ok(COLOR_KEYWORDS.has(word.toLowerCase()), `${describe(rule)} paints ${word} in ${property}`);
        }
      }
    }
  }

  const accentRules = rules.filter((rule) => rule.declarations.some(({ value }) => ACCENT_USE.test(value)));
  assert.ok(accentRules.length > 0, "nothing uses --lspc-accent");
  const marks = new Set();
  for (const rule of accentRules) {
    for (const selector of rule.selectors) {
      if (SELECTED.test(withoutNot(selector))) continue;
      // A mark hidden at rest, such as the check, may carry the accent if
      // only a selected state shows it.
      const hidden = rule.declarations.some(
        ({ property, value }) => property === "visibility" && value.toLowerCase() === "hidden",
      );
      assert.ok(hidden, `${selector} uses Playback Violet without a selected state`);
      const classes = [...lastCompound(selector).matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
      assert.ok(classes.length > 0, `${selector} uses Playback Violet without a selected state`);
      for (const name of classes) marks.add(name);
    }
  }
  let shown = 0;
  for (const rule of rules) {
    const shows = rule.declarations.some(
      ({ property, value }) =>
        property === "visibility" && value.toLowerCase() !== "hidden",
    );
    if (!shows) continue;
    for (const selector of rule.selectors) {
      const compound = lastCompound(selector);
      if (![...marks].some((name) => hasClass(compound, name))) continue;
      assert.match(withoutNot(selector), SELECTED, `${selector} shows Playback Violet without a selected state`);
      shown += 1;
    }
  }
  if (marks.size) assert.ok(shown > 0, `nothing shows ${[...marks].join(", ")}`);
}

// Design, theme: LingQ keeps is-light-theme set in its dark theme, so dark
// styles key on theme-luminosity-dark, which also sets color-scheme: dark.
function checkDarkTheme(css, scripts) {
  assert.doesNotMatch(stripCssComments(css), /is-light-theme/, "styles.css keys on is-light-theme");
  for (const [file, source] of Object.entries(scripts)) {
    assert.doesNotMatch(stripJsComments(source), /is-light-theme/, `${file} keys on is-light-theme`);
  }
  const dark = cssRules(css).filter((rule) =>
    rule.selectors.some(
      (selector) =>
        /\.theme-luminosity-dark(?![\w-])/.test(selector) && hasClass(lastCompound(selector), "lspc-controls"),
    ),
  );
  assert.ok(
    dark.some((rule) => rule.declarations.some(({ property }) => property === "--lspc-accent")),
    "the dark theme doesn't set --lspc-accent",
  );
  assert.ok(
    dark.some((rule) =>
      rule.declarations.some(({ property, value }) => property === "color-scheme" && /\bdark\b/.test(value)),
    ),
    "the dark theme doesn't set color-scheme: dark",
  );
}

function pixels(value) {
  const match = value.trim().match(/^(-?[\d.]+)(px|rem|em)$/i);
  if (!match) return null;
  return parseFloat(match[1]) * (match[2].toLowerCase() === "px" ? 1 : 16);
}

// Design: 44px targets on every rule for the companion's buttons, and no
// popover motion under prefers-reduced-motion.
function checkTargets(css) {
  const rules = cssRules(css);
  for (const name of ["lspc-item", "lspc-menu-item", "lspc-focus-exit"]) {
    const base = rules.find(
      (rule) => rule.within.length === 0 && rule.selectors.includes(`.${name}`),
    );
    assert.ok(base, `.${name} has no base rule`);
    assert.ok(
      base.declarations.some(({ property, value }) => property === "min-height" && pixels(value) >= 44),
      `.${name} doesn't set a 44px min-height`,
    );
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        if (selector.includes("::")) continue;
        if (!hasClass(lastCompound(selector), name)) continue;
        for (const { property, value } of rule.declarations) {
          if (property === "min-height" || property === "height") {
            assert.ok(pixels(value) >= 44, `${selector} sets ${property}: ${value}`);
          } else if (property === "min-width" || property === "width" || property === "max-height") {
            const px = pixels(value);
            assert.ok(px === null || px >= 44, `${selector} sets ${property}: ${value}`);
          }
        }
      }
    }
  }
  const reduced = rules.filter((rule) =>
    rule.within.some((prelude) => /prefers-reduced-motion\s*:\s*reduce/i.test(prelude)),
  );
  assert.ok(
    reduced.some(
      (rule) =>
        rule.selectors.includes(".lspc-popover") &&
        rule.declarations.some(({ property, value }) => property === "animation" && value === "none"),
    ),
    "popovers keep their motion under prefers-reduced-motion",
  );
}

// ---------------------------------------------------------------- JS

// Tokenizes JavaScript into comments, string literals (template literals
// yield each static part), and code, handling regex literals.
function jsTokens(source) {
  const tokens = [];
  let i = 0;
  let last = ""; // the last significant code character, to tell / from a regex
  let lastWord = "";
  const braces = []; // "{" for a block, "`" for a template ${ } expression
  const regexAllowed = () =>
    last === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(last) || /^(return|typeof|case|do|else|in|of|void|yield|await)$/.test(lastWord);

  function template() {
    let text = "";
    i += 1;
    while (i < source.length) {
      const char = source[i];
      if (char === "\\") {
        text += source.slice(i, i + 2);
        i += 2;
      } else if (char === "`") {
        i += 1;
        tokens.push({ type: "string", value: text });
        return;
      } else if (char === "$" && source[i + 1] === "{") {
        tokens.push({ type: "string", value: text });
        text = "";
        i += 2;
        braces.push("`");
        last = "{";
        return;
      } else {
        text += char;
        i += 1;
      }
    }
    tokens.push({ type: "string", value: text });
  }

  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (/\s/.test(char)) {
      i += 1;
    } else if (char === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      tokens.push({ type: "comment", value: source.slice(i, stop) });
      i = stop;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      tokens.push({ type: "comment", value: source.slice(i, stop) });
      i = stop;
    } else if (char === '"' || char === "'") {
      const end = stringEnd(source, i);
      tokens.push({ type: "string", value: source.slice(i + 1, end - 1) });
      i = end;
      last = char;
      lastWord = "";
    } else if (char === "`") {
      template();
      last = "`";
      lastWord = "";
    } else if (char === "}" && braces.at(-1) === "`") {
      braces.pop();
      template();
      last = "`";
      lastWord = "";
    } else if (char === "/" && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && (source[j] !== "/" || inClass)) {
        if (source[j] === "\\") j += 1;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j += 1;
      }
      j += 1;
      while (/[a-z]/i.test(source[j] ?? "")) j += 1;
      tokens.push({ type: "regex", value: source.slice(i, j) });
      i = j;
      last = "/";
      lastWord = "";
    } else {
      if (char === "{") braces.push("{");
      else if (char === "}") braces.pop();
      const word = source.slice(i).match(/^[\w$]+/)?.[0];
      tokens.push({ type: "code", value: word ?? char, start: i });
      i += word ? word.length : 1;
      last = word ? "a" : char;
      lastWord = word ?? "";
    }
  }
  return tokens;
}

function stripJsComments(source) {
  return jsTokens(source)
    .filter((token) => token.type !== "comment")
    .map((token) => (token.type === "string" ? JSON.stringify(token.value) : token.value))
    .join(" ");
}

// CONTEXT.md's rejected terms. A lowercase token or token list, such as an
// iframe's "autoplay; fullscreen" allow attribute, is a DOM name, not text.
const AVOIDED = /\b(autoplay|fullscreen|intensive listening|pause on interaction|pause button)\b/i;
const DOM_TOKENS = /^[a-z][\w-]*(\s*;\s*[a-z][\w-]*)*;?$/;

function checkRejectedTerms(scripts, css, readme) {
  for (const [file, source] of Object.entries(scripts)) {
    for (const token of jsTokens(source)) {
      if (token.type !== "string" || DOM_TOKENS.test(token.value.trim())) continue;
      assert.doesNotMatch(token.value, AVOIDED, `${file}: ${JSON.stringify(token.value)}`);
    }
  }
  for (const rule of cssRules(css)) {
    for (const { property, value } of rule.declarations) {
      if (property !== "content") continue;
      for (const [, , text] of value.matchAll(/(["'])((?:\\.|(?!\1).)*)\1/g)) {
        assert.doesNotMatch(text, AVOIDED, `styles.css content: ${text}`);
      }
    }
  }
  assert.doesNotMatch(readme.replace(/<!--[\s\S]*?-->/g, ""), AVOIDED, "README.md");
}

// The source text of the array or object literal assigned to `name`.
function literalSource(source, name) {
  const tokens = jsTokens(source);
  const at = tokens.findIndex(
    (token, index) =>
      token.type === "code" &&
      token.value === name &&
      tokens[index + 1]?.value === "=" &&
      /^[[{]$/.test(tokens[index + 2]?.value),
  );
  assert.ok(at !== -1, `no ${name} literal`);
  let depth = 0;
  for (const token of tokens.slice(at + 2)) {
    if (token.type !== "code") continue;
    if (token.value === "[" || token.value === "{") depth += 1;
    else if ((token.value === "]" || token.value === "}") && --depth === 0) {
      return source.slice(tokens[at + 2].start, token.start + 1);
    }
  }
  throw new Error(`unterminated ${name}`);
}

// Every key core.claimShortcut takes, probed with real-looking keydowns:
// printable ASCII in both cases, digits, and the named keys.
function handledShortcuts(core) {
  const named = [
    "Enter", "Escape", "Tab", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown",
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", ...Array.from({ length: 12 }, (_, n) => `F${n + 1}`),
  ];
  const printable = Array.from({ length: 95 }, (_, n) => String.fromCharCode(32 + n));
  const handled = new Set();
  for (const key of [...printable, ...named]) {
    const code = key === " " ? "Space" : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key;
    const event = {
      key,
      code,
      type: "keydown",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      preventDefault() {},
      stopImmediatePropagation() {},
    };
    if (core.claimShortcut(event, true, {})) handled.add(code === "Space" ? "Space" : key.toUpperCase());
  }
  return [...handled].sort();
}

// The page shortcuts are listed in three places: core, the menu, and the README.
function checkShortcuts(core, content, readme) {
  const handled = handledShortcuts(core);
  assert.ok(handled.length > 0, "core handles no shortcuts");

  const menu = vm.runInNewContext(`(${literalSource(content, "SHORTCUTS")})`);
  const listed = menu.flatMap(([keys]) => keys).map((key) => key.trim().toUpperCase().replace(/^SPACE$/, "Space"));
  assert.deepEqual([...listed].sort(), handled, "the menu's SHORTCUTS differ from core");

  const heading = readme.match(/^(#{1,6})\s+Keyboard shortcuts\s*$/im);
  assert.ok(heading, "README.md has no Keyboard shortcuts section");
  const after = readme.slice(heading.index + heading[0].length);
  const end = after.search(new RegExp(`^#{1,${heading[1].length}}\\s`, "m"));
  const section = end === -1 ? after : after.slice(0, end);
  const documented = [];
  for (const line of section.split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cell = line.trim().replace(/^\|/, "").split("|")[0].trim();
    const keys = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    if (!keys.length) continue; // the header row
    documented.push(...keys.map((key) => key.trim().toUpperCase().replace(/^SPACE$/, "Space")));
  }
  assert.deepEqual([...documented].sort(), handled, "the README's shortcut table differs from core");
}

// ---------------------------------------------------------------- docs

// Every relative link, every repo path named in agent docs, and every
// Claude Code @import must exist. `exists` takes a repo-relative path.
function checkDocPaths(docs, exists, dirname) {
  for (const [doc, text] of Object.entries(docs)) {
    const prose = text.replace(/^```[\s\S]*?^```/gm, "");
    for (const [, target] of prose.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      assert.ok(exists(`${dirname(doc)}/${target}`), `${doc} links to missing ${target}`);
    }
    if (doc === "AGENTS.md" || doc === "CLAUDE.md" || doc.startsWith("docs/agents/")) {
      for (const [, named] of prose.matchAll(/`((?:[\w.-]+\/)*[\w-]+\.(?:md|js|json|css))`/g)) {
        assert.ok(exists(named), `${doc} names missing ${named}`);
      }
    }
    if (doc === "AGENTS.md" || doc === "CLAUDE.md") {
      const outsideCode = prose.replace(/`[^`\n]*`/g, "");
      for (const [, imported] of outsideCode.matchAll(/(?:^|\s)@((?:~\/|\.{1,2}\/|[\w-])[\w./-]*)/gm)) {
        if (doc === "AGENTS.md" && !/[./]/.test(imported)) continue;
        if (imported.startsWith("~/")) continue;
        assert.ok(exists(`${dirname(doc)}/${imported}`), `${doc} imports missing @${imported}`);
      }
    }
  }
}

module.exports = {
  checkDarkTheme,
  checkDocPaths,
  checkFonts,
  checkNoGradientOrBlur,
  checkOneAccent,
  checkRejectedTerms,
  checkShortcuts,
  checkTargets,
  cssRules,
  handledShortcuts,
  jsTokens,
};
