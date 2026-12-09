// A small DOM for running src/content.js under node: elements, the selectors
// content.js uses, event dispatch with capture and bubbling, and
// MutationObservers delivered as microtasks. It follows the real DOM where
// content.js depends on it and leaves the rest out.
"use strict";

const PART =
  /^(?:([a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:(\^=|=)(?:'([^']*)'|"([^"]*)"))?\]|:([\w-]+))/;

// A selector list as its complex selectors, each a run of compounds joined by
// a descendant (" ") or child (">") combinator.
function parseSelector(text) {
  return text.split(",").map((complex) => {
    const steps = [];
    let rest = complex.trim();
    let combinator = null;
    while (rest) {
      const compound = { tag: null, id: null, classes: [], attributes: [], pseudos: [] };
      let size = 0;
      for (let part = PART.exec(rest); part; part = PART.exec(rest)) {
        const [all, tag, id, className, attribute, operator, single, double, pseudo] = part;
        if (tag) compound.tag = tag.toLowerCase();
        if (id) compound.id = id;
        if (className) compound.classes.push(className);
        if (attribute) compound.attributes.push({ name: attribute, operator, value: single ?? double });
        if (pseudo) compound.pseudos.push(pseudo);
        rest = rest.slice(all.length);
        size += 1;
      }
      const gap = /^\s*(>)?\s*/.exec(rest);
      if (!size || (rest && !gap[0])) throw new Error(`unsupported selector: ${text}`);
      steps.push({ combinator, compound });
      combinator = gap[1] ? ">" : " ";
      rest = rest.slice(gap[0].length);
    }
    return steps;
  });
}

function matchesCompound(node, compound, scope) {
  return (
    (!compound.tag || node.localName === compound.tag) &&
    (!compound.id || node.id === compound.id) &&
    compound.classes.every((name) => node.classList.contains(name)) &&
    compound.attributes.every(({ name, operator, value }) => {
      const actual = node.getAttribute(name);
      if (actual === null) return false;
      if (operator === "=") return actual === value;
      return operator === "^=" ? actual.startsWith(value) : true;
    }) &&
    compound.pseudos.every((pseudo) => {
      if (pseudo === "scope") return node === scope;
      if (pseudo === "checked") return node.checked === true;
      throw new Error(`unsupported pseudo-class: ${pseudo}`);
    })
  );
}

function matchesFrom(node, steps, index, scope) {
  if (!matchesCompound(node, steps[index].compound, scope)) return false;
  if (index === 0) return true;
  if (steps[index].combinator === ">") {
    return Boolean(node.parentElement) && matchesFrom(node.parentElement, steps, index - 1, scope);
  }
  for (let above = node.parentElement; above; above = above.parentElement) {
    if (matchesFrom(above, steps, index - 1, scope)) return true;
  }
  return false;
}

function matchesSelector(node, selector, scope) {
  return parseSelector(selector).some((steps) => matchesFrom(node, steps, steps.length - 1, scope));
}

class Event {
  constructor(type, init = {}) {
    Object.assign(this, { bubbles: false, detail: 0, isTrusted: false, ...init });
    this.type = type;
    this.target = null;
    this.currentTarget = null;
    this.defaultPrevented = false;
    this.stopped = false;
    this.stoppedNow = false;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.stopped = true;
  }

  stopImmediatePropagation() {
    this.stopped = true;
    this.stoppedNow = true;
  }
}

class MouseEvent extends Event {
  constructor(type, init = {}) {
    super(type, { clientX: 0, clientY: 0, ...init });
  }
}

class EventTarget {
  constructor() {
    this.listeners = [];
  }

  addEventListener(type, listener, options) {
    const capture = options === true || Boolean(options?.capture);
    this.listeners.push({ type, listener, capture });
  }

  // Runs this node's listeners for one phase. At the target, capture
  // listeners run before the others, as in current browsers.
  runListeners(event, phases) {
    event.currentTarget = this;
    for (const capture of phases) {
      for (const entry of [...this.listeners]) {
        if (event.stoppedNow) return;
        if (entry.type === event.type && entry.capture === capture) entry.listener.call(this, event);
      }
    }
  }

  dispatchEvent(event) {
    event.target = this;
    const path = [];
    for (let node = this; node; node = node.parentNode) path.push(node);
    const view = path.at(-1).defaultView;
    if (view) path.push(view);
    for (let index = path.length - 1; index > 0 && !event.stopped; index -= 1) {
      path[index].runListeners(event, [true]);
    }
    if (!event.stopped) this.runListeners(event, [true, false]);
    for (let index = 1; event.bubbles && index < path.length && !event.stopped; index += 1) {
      path[index].runListeners(event, [false]);
    }
    return !event.defaultPrevented;
  }
}

class Text {
  constructor(data) {
    this.data = String(data);
    this.parentNode = null;
  }

  get textContent() {
    return this.data;
  }
}

const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

// An element's inline style, kept in its style attribute.
class Style {
  constructor(owner) {
    this.owner = owner;
    this.properties = new Map();
  }

  write() {
    const text = [...this.properties].map(([name, value]) => `${name}: ${value};`).join(" ");
    this.owner.attributes.set("style", text);
  }

  setProperty(name, value) {
    this.properties.set(name, String(value));
    this.write();
  }

  removeProperty(name) {
    if (this.properties.delete(name)) this.write();
  }

  get left() {
    return this.properties.get("left") ?? "";
  }

  set left(value) {
    this.setProperty("left", value);
  }
}

class ClassList {
  constructor(owner) {
    this.owner = owner;
  }

  get names() {
    return (this.owner.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  }

  contains(name) {
    return this.names.includes(name);
  }

  // add and remove write the attribute even when nothing changes, which an
  // observer of the class sees. toggle leaves an unchanged class alone.
  add(...added) {
    this.owner.setAttribute("class", [...new Set([...this.names, ...added])].join(" "));
  }

  remove(...removed) {
    this.owner.setAttribute("class", this.names.filter((name) => !removed.includes(name)).join(" "));
  }

  toggle(name, force = !this.contains(name)) {
    if (force !== this.contains(name)) this[force ? "add" : "remove"](name);
    return force;
  }
}

class Element extends EventTarget {
  constructor(ownerDocument, localName) {
    super();
    this.ownerDocument = ownerDocument;
    this.localName = localName.toLowerCase();
    this.parentNode = null;
    this.childNodes = [];
    this.attributes = new Map();
    this.classList = new ClassList(this);
    this.style = new Style(this);
    this.animations = [];
    // A test sets rect to give the element a box.
    this.rect = null;
    this.dataset = new Proxy(
      {},
      {
        get: (_, name) => this.attributes.get(`data-${kebab(name)}`),
        set: (_, name, value) => {
          this.setAttribute(`data-${kebab(name)}`, value);
          return true;
        },
      },
    );
  }

  get parentElement() {
    return this.parentNode instanceof Element ? this.parentNode : null;
  }

  get children() {
    return this.childNodes.filter((node) => node instanceof Element);
  }

  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get previousElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) - 1] ?? null;
  }

  get isConnected() {
    for (let node = this; node; node = node.parentNode) {
      if (node === this.ownerDocument) return true;
    }
    return false;
  }

  get isContentEditable() {
    return false;
  }

  get textContent() {
    return this.childNodes.map((node) => node.textContent).join("");
  }

  set textContent(value) {
    this.replaceChildren(...(value === "" ? [] : [value]));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "class") this.ownerDocument.mutated("attributes", this, "class");
  }

  removeAttribute(name) {
    if (this.attributes.delete(name) && name === "class") {
      this.ownerDocument.mutated("attributes", this, "class");
    }
  }

  get hidden() {
    return this.hasAttribute("hidden");
  }

  set hidden(value) {
    if (value) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }

  detach() {
    const parent = this.parentNode;
    if (!parent) return;
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
    this.parentNode = null;
    this.ownerDocument.mutated("childList", parent);
  }

  insertBefore(node, reference) {
    const child = node instanceof Element ? node : new Text(node);
    if (child instanceof Element) child.detach();
    const index = reference ? this.childNodes.indexOf(reference) : this.childNodes.length;
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    this.ownerDocument.mutated("childList", this);
    return child;
  }

  append(...nodes) {
    for (const node of nodes) this.insertBefore(node, null);
  }

  after(node) {
    this.parentNode.insertBefore(node, this.nextSibling);
  }

  remove() {
    this.detach();
  }

  replaceWith(node) {
    this.parentNode.insertBefore(node, this);
    this.detach();
  }

  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) {
      if (child instanceof Element) {
        child.detach();
      } else {
        this.childNodes.splice(this.childNodes.indexOf(child), 1);
        this.ownerDocument.mutated("childList", this);
      }
    }
    this.append(...nodes);
  }

  contains(node) {
    for (let above = node; above; above = above.parentNode) {
      if (above === this) return true;
    }
    return false;
  }

  matches(selector) {
    return matchesSelector(this, selector, this);
  }

  closest(selector) {
    for (let node = this; node; node = node.parentElement) {
      if (node.matches(selector)) return node;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector, this)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  // Like the real click(): an untrusted click with no click count.
  click() {
    this.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  blur() {
    if (this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }

  getBoundingClientRect() {
    const { left = 0, top = 0, width = 0, height = 0 } = this.rect ?? {};
    return { left, top, width, height, right: left + width, bottom: top + height };
  }

  getClientRects() {
    return this.isConnected ? [this.getBoundingClientRect()] : [];
  }

  get offsetHeight() {
    return this.rect?.height ?? 0;
  }

  get clientHeight() {
    return this.rect?.height ?? 0;
  }

  getAnimations() {
    return this.animations;
  }

  animate(keyframes, options) {
    const animation = {
      id: options.id,
      currentTime: 0,
      cancel: () => this.animations.splice(this.animations.indexOf(animation), 1),
    };
    this.animations.push(animation);
    return animation;
  }
}

// Properties that live in an attribute, which selectors read.
for (const [property, attribute] of [
  ["id", "id"],
  ["className", "class"],
  ["name", "name"],
  ["type", "type"],
  ["src", "src"],
  ["tabIndex", "tabindex"],
]) {
  Object.defineProperty(Element.prototype, property, {
    get() {
      return this.getAttribute(attribute) ?? "";
    },
    set(value) {
      this.setAttribute(attribute, value);
    },
  });
}

class Document extends EventTarget {
  constructor(defaultView) {
    super();
    this.defaultView = defaultView;
    this.parentNode = null;
    this.observations = [];
    this.title = "";
    this.documentElement = new Element(this, "html");
    this.documentElement.parentNode = this;
    this.body = this.createElement("body");
    this.documentElement.append(this.body);
    this.activeElement = this.body;
  }

  createElement(localName) {
    return new Element(this, localName);
  }

  createElementNS(namespace, localName) {
    return new Element(this, localName);
  }

  querySelectorAll(selector) {
    const root = this.documentElement;
    return [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  elementFromPoint() {
    return null;
  }

  // Queues a record for each observer watching a connected target. An observer
  // hears of a batch once, in a microtask, as real observers do.
  mutated(type, target, attribute) {
    if (!target.isConnected) return;
    for (const { observer, root, options } of this.observations) {
      const watched = options.subtree ? root.contains(target) : root === target;
      const wanted =
        type === "childList"
          ? options.childList
          : options.attributes && (options.attributeFilter?.includes(attribute) ?? true);
      if (!watched || !wanted) continue;
      observer.records.push({ type, target, attributeName: attribute ?? null });
      if (observer.records.length > 1) continue;
      queueMicrotask(() => {
        const records = observer.records.splice(0);
        if (records.length) observer.callback(records, observer);
      });
    }
  }
}

function createDom() {
  const window = new EventTarget();
  window.top = window;
  const document = new Document(window);

  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.records = [];
    }

    observe(root, options) {
      document.observations.push({ observer: this, root, options });
    }

    disconnect() {
      document.observations = document.observations.filter(({ observer }) => observer !== this);
      this.records.length = 0;
    }
  }

  return { window, document, Event, MouseEvent, MutationObserver };
}

module.exports = { createDom };
