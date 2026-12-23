/* ブラウザの無い環境で一覧ページを動かすための、小さなDOMの代用品。
   一覧ページが使う範囲だけを持つ。見た目（位置・大きさ・CSS）は再現しない。 */
'use strict';
const VOID = new Set(['meta', 'link', 'br', 'hr', 'img', 'input', 'path', 'circle', 'rect']);
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0'};
const decode = text => text.replace(/&(\w+);/g, (all, name) => ENTITIES[name] || all);
const camel = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

class Emitter {
  constructor() { this.listeners = []; }
  addEventListener(type, run, options) { this.listeners.push({type, run, capture: options === true || !!(options && options.capture)}); }
  removeEventListener(type, run) { this.listeners = this.listeners.filter(item => item.type !== type || item.run !== run); }
}

class Text {
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
  get textContent() { return this.data; }
  get nextSibling() { return sibling(this, 1); }
  remove() { detach(this); }
  cloneNode() { return new Text(this.data); }
}
function detach(node) {
  const parent = node.parentNode;
  if (parent) parent.childNodes.splice(parent.childNodes.indexOf(node), 1);
  node.parentNode = null;
}
function sibling(node, step, elements) {
  if (!node.parentNode) return null;
  const list = elements ? node.parentNode.children : node.parentNode.childNodes;
  return list[list.indexOf(node) + step] || null;
}

function parseSimple(text) {
  const tests = [];
  let rest = text;
  while (rest) {
    let m;
    if ((m = /^\*/.exec(rest))) { /* すべて */ }
    else if ((m = /^[a-zA-Z][\w-]*/.exec(rest))) { const tag = m[0].toLowerCase(); tests.push(el => el.localName === tag); }
    else if ((m = /^#([\w-]+)/.exec(rest))) { const id = m[1]; tests.push(el => el.id === id); }
    else if ((m = /^\.([\w-]+)/.exec(rest))) { const name = m[1]; tests.push(el => el.classList.contains(name)); }
    else if ((m = /^\[([\w-]+)(?:([\^$]?=)"?([^"\]]*)"?)?\]/.exec(rest))) {
      const [, name, op, value] = m;
      tests.push(el => { const got = el.getAttribute(name); return got !== null && (!op || (op === '=' ? got === value : op === '^=' ? got.startsWith(value) : got.endsWith(value))); });
    } else if ((m = /^:not\(([^()]*)\)/.exec(rest))) { const inner = m[1]; tests.push(el => !el.matches(inner)); }
    else throw new Error('未対応のセレクタ: ' + text);
    rest = rest.slice(m[0].length);
  }
  return el => tests.every(test => test(el));
}
const cache = new Map();
function selector(text) {
  if (!cache.has(text)) cache.set(text, text.split(/,(?![^(]*\))/).map(part =>
    part.trim().replace(/\s*>\s*/g, ' > ').split(/\s+(?![^(]*\))/).map(token => token === '>' ? '>' : parseSimple(token))));
  return cache.get(text);
}
function matchChain(el, chain, index) {
  if (!chain[index](el)) return false;
  if (index === 0) return true;
  if (chain[index - 1] === '>') return el.parentElement ? matchChain(el.parentElement, chain, index - 2) : false;
  for (let up = el.parentElement; up; up = up.parentElement) if (matchChain(up, chain, index - 1)) return true;
  return false;
}

class Element extends Emitter {
  constructor(document, name) {
    super();
    Object.assign(this, {nodeType: 1, ownerDocument: document, localName: name.toLowerCase(), childNodes: [], parentNode: null, attributes: new Map(), style: {}, value: ''});
    if (this.localName === 'template') this.content = new Element(document, 'fragment');
    const self = this;
    this.dataset = new Proxy({}, {
      get: (_, key) => typeof key === 'string' && self.attributes.has('data-' + kebab(key)) ? self.attributes.get('data-' + kebab(key)) : undefined,
      set: (_, key, value) => { self.attributes.set('data-' + kebab(key), String(value)); return true; },
      has: (_, key) => self.attributes.has('data-' + kebab(String(key))),
      deleteProperty: (_, key) => { self.attributes.delete('data-' + kebab(key)); return true; },
    });
    const names = () => (self.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    const write = list => self.setAttribute('class', [...new Set(list)].join(' '));
    this.classList = {
      contains: name => names().includes(name),
      add: (...more) => write([...names(), ...more]),
      remove: (...gone) => write(names().filter(name => !gone.includes(name))),
      toggle: (name, force = !names().includes(name)) => { write(force ? [...names(), name] : names().filter(item => item !== name)); return force; },
    };
  }
  get tagName() { return this.localName.toUpperCase(); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get href() { const raw = this.getAttribute('href'); return raw === null ? '' : new URL(raw, this.ownerDocument.baseURI).href; }
  set href(value) { this.setAttribute('href', value); }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get parentElement() { return this.parentNode && this.parentNode.localName !== 'fragment' ? this.parentNode : null; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { return sibling(this, 1); }
  get nextElementSibling() { return sibling(this, 1, true); }
  get previousElementSibling() { return sibling(this, -1, true); }
  get rows() { return this.children.filter(el => el.localName === 'tr'); }
  get cells() { return this.children.filter(el => el.localName === 'td' || el.localName === 'th'); }
  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  set textContent(value) { this.replaceChildren(String(value)); }
  set innerHTML(html) { this.replaceChildren(); parseInto(this, html); }
  insertBefore(node, reference) {
    if (typeof node === 'string') node = new Text(node);
    if (node.localName === 'fragment') { [...node.childNodes].forEach(child => this.insertBefore(child, reference)); return node; }
    detach(node);
    const index = reference ? this.childNodes.indexOf(reference) : this.childNodes.length;
    if (index < 0) throw new Error('挿入先がありません');
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  append(...nodes) { nodes.forEach(node => this.insertBefore(node, null)); }
  after(...nodes) { const next = this.nextSibling; nodes.forEach(node => this.parentNode.insertBefore(node, next)); }
  replaceWith(node) { this.parentNode.insertBefore(node, this); this.remove(); }
  replaceChildren(...nodes) { [...this.childNodes].forEach(detach); this.append(...nodes); }
  remove() { detach(this); }
  cloneNode(deep) {
    const copy = new Element(this.ownerDocument, this.localName);
    this.attributes.forEach((value, name) => copy.setAttribute(name, value));
    if (deep) this.childNodes.forEach(child => copy.append(child.cloneNode(true)));
    return copy;
  }
  contains(node) { for (let up = node; up; up = up.parentNode) if (up === this) return true; return false; }
  matches(text) { return selector(text).some(chain => matchChain(this, chain, chain.length - 1)); }
  closest(text) { for (let el = this; el; el = el.parentElement) if (el.matches(text)) return el; return null; }
  querySelectorAll(text) { const found = []; const walk = el => el.children.forEach(child => { if (child.matches(text)) found.push(child); walk(child); }); walk(this); return found; }
  querySelector(text) { return this.querySelectorAll(text)[0] || null; }
  focus() { this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return {left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0}; }
  dispatchEvent(event) {
    event.target = this;
    const path = [];
    for (let node = this; node; node = node.parentNode) path.push(node);
    const run = (node, capture) => node.listeners.filter(item => item.type === event.type && item.capture === capture).forEach(item => { if (!event.stopped) item.run.call(node, event); });
    [...path].reverse().forEach(node => run(node, true));
    (event.bubbles ? path : [this]).forEach(node => run(node, false));
    return !event.defaultPrevented;
  }
  click() {
    if (this.localName === 'input' && this.getAttribute('type') === 'checkbox') this.checked = !this.checked;
    this.dispatchEvent(makeEvent('click', {bubbles: true, detail: 1}));
    if (this.localName === 'input') this.dispatchEvent(makeEvent('change', {bubbles: true}));
  }
}
for (const name of ['hidden', 'open', 'disabled', 'checked']) Object.defineProperty(Element.prototype, name, {
  get() { return this.hasAttribute(name); }, set(on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); },
});
for (const name of ['title', 'type', 'rel']) Object.defineProperty(Element.prototype, name, {
  get() { return this.getAttribute(name) || ''; }, set(value) { this.setAttribute(name, value); },
});

function makeEvent(type, init = {}) {
  return {type, bubbles: false, ...init, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }};
}

function parseInto(parent, html) {
  const stack = [parent];
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+/gi;
  let m;
  while ((m = token.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[1]) { while (stack.length > 1 && stack.pop().localName !== m[1].toLowerCase()) { /* 省略された終了タグ */ } }
    else if (m[2]) {
      const el = new Element(parent.ownerDocument || parent, m[2]);
      for (const [, name, value] of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) el.setAttribute(name, decode(value || ''));
      if (el.localName === 'input') el.value = el.getAttribute('value') || '';
      (top.content || top).append(el);
      if (el.localName === 'script' || el.localName === 'style') {
        const end = html.indexOf('</' + el.localName, token.lastIndex);
        el.append(html.slice(token.lastIndex, end));
        token.lastIndex = html.indexOf('>', end) + 1;
      } else if (!m[4] && !VOID.has(el.localName)) stack.push(el);
    } else if (!m[0].startsWith('<')) (top.content || top).append(decode(m[0]));
  }
}

function createDocument(html, url) {
  const document = new Element(null, 'document');
  document.ownerDocument = document;
  document.baseURI = url;
  document.hidden = false;
  document.createElement = name => new Element(document, name);
  document.getElementById = id => document.querySelector('#' + id);
  parseInto(document, html);
  document.documentElement = document.querySelector('html');
  document.body = document.querySelector('body');
  return document;
}

module.exports = {createDocument, makeEvent, Emitter};
