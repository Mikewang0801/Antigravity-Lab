'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { createDesktopUpdater } = require('../lab/updater-desktop.cjs');

function createDomHarness() {
  const makeNode = (tagName) => ({
    tagName: String(tagName || 'div').toUpperCase(),
    children: [],
    parentElement: null,
    dataset: {},
    style: {},
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    attributes: new Map(),
    listeners: new Map(),
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
    },
    setAttribute(key, value) {
      this.attributes.set(key, String(value));
      if (key === 'data-testid') this.dataset.testid = String(value);
    },
    getAttribute(key) {
      if (key === 'data-testid' && this.dataset.testid) return this.dataset.testid;
      return this.attributes.get(key) ?? null;
    },
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    },
    appendChild(child) {
      this.append(child);
      return child;
    },
    append(...items) {
      for (const item of items) {
        if (item == null) continue;
        const child = typeof item === 'string' ? { tagName: '#text', textContent: item, parentElement: this } : item;
        if (child.parentElement) {
          const prevIdx = child.parentElement.children.indexOf(child);
          if (prevIdx >= 0) child.parentElement.children.splice(prevIdx, 1);
        }
        child.parentElement = this;
        this.children.push(child);
      }
    },
    insertBefore(node, before) {
      if (node.parentElement) {
        const prevIdx = node.parentElement.children.indexOf(node);
        if (prevIdx >= 0) node.parentElement.children.splice(prevIdx, 1);
      }
      node.parentElement = this;
      const idx = before ? this.children.indexOf(before) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
    },
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    },
    querySelector(selector) {
      if (selector === '[data-testid="settings-button"]') {
        const stack = [...this.children];
        while (stack.length) {
          const node = stack.shift();
          if (node.dataset?.testid === 'settings-button') return node;
          if (Array.isArray(node.children)) stack.unshift(...node.children);
        }
      }
      return null;
    },
  });

  const body = makeNode('body');
  const footer = makeNode('div');
  const settingsBtn = makeNode('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  footer.append(settingsBtn);
  body.append(footer);
  const doc = {
    body,
    documentElement: { lang: 'zh-CN', children: [body] },
    createElement: tag => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: text => ({ tagName: '#text', textContent: String(text), parentElement: null }),
    querySelector: sel => body.querySelector(sel),
  };
  return { doc, footer, settingsBtn };
}

test('desktop updater exposes live getUpdateState and onStateChange events', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lab-state-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const labDir = path.join(dir, 'lab');
  const userData = path.join(dir, 'userData');
  fs.mkdirSync(labDir, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(labDir, 'build-info.json'), JSON.stringify({
    labVersion: '1.3.6', antigravityVersion: '2.41.1', platform: 'win32', arch: 'x64',
    zh: false, powertools: true, ssh: false, wsl: false, googleImport: false,
  }));

  let hostState = { type: 'idle' };
  const release = {
    labVersion: '1.3.7',
    supportedAntigravity: { 'win32-x64': ['2.41.1'] },
    assets: {
      'Antigravity-Lab-Installer-Lite.zip': {
        sha256: 'a'.repeat(64),
        url: 'https://github.com/Mikewang0801/Antigravity-Lab/releases/download/v1.3.7/Antigravity-Lab-Installer-Lite.zip',
      },
    },
  };
  const updater = createDesktopUpdater({
    labDir,
    platform: 'win32',
    getUserData: () => userData,
    getAppPath: () => path.join(dir, 'Antigravity Lab', 'resources', 'app.asar'),
    initialDelayMs: 60000,
    fetchImpl: async () => new Response(JSON.stringify(release), { status: 200 }),
    sourceFinder: async () => ({ path: 'C:\\Antigravity', version: '2.41.1', arch: 'x64' }),
    dialogs: {
      showUpToDate: async () => {},
      showCheckError: async () => {},
    },
  });
  updater.initAutoUpdater(false, { getSetting: async () => false }, {
    broadcastState: state => { hostState = state; },
    getLastState: () => hostState,
  });

  const events = [];
  const off = updater.onStateChange(snapshot => events.push(snapshot));
  assert.deepEqual(updater.getUpdateState(), {
    type: 'idle',
    version: null,
    waitingTargetAg: null,
    currentLabVersion: '1.3.6',
    antigravityVersion: '2.41.1',
  });

  await updater.checkForUpdates(false);
  off();
  assert.deepEqual(events.map(e => e.type), ['checking for updates', 'downloaded']);
  assert.equal(updater.getUpdateState().type, 'downloaded');
  assert.equal(updater.getUpdateState().version, 'v1.3.7');
});

test('lab-panel-updater mounts above settings-button and reflects update states', async () => {
  const { doc, footer, settingsBtn } = createDomHarness();
  let stateListener = null;
  let checkClicks = 0;

  const sandbox = {
    window: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    queueMicrotask,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    globalThis: null,
    __agyLabBridge: {
      invoke(cmd) {
        if (cmd === 'update-state') {
          return Promise.resolve({ type: 'idle', version: null, waitingTargetAg: null, currentLabVersion: '1.3.6' });
        }
        if (cmd === 'check-for-updates') {
          checkClicks += 1;
          return Promise.resolve();
        }
        return Promise.resolve();
      },
      on(name, fn) {
        if (name === 'update-state-changed') stateListener = fn;
        return () => {};
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.top = sandbox;

  const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'lab', 'lab-panel-core.js'), 'utf8');
  const updaterSrc = fs.readFileSync(path.join(__dirname, '..', 'lab', 'lab-panel-updater.js'), 'utf8');
  vm.runInNewContext(coreSrc, sandbox);
  vm.runInNewContext(updaterSrc, sandbox);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(footer.children.length, 2);
  const wrap = footer.children[0];
  assert.equal(footer.children[1], settingsBtn);
  const btn = wrap.children[0];
  assert.equal(btn.dataset.testid, 'agy-lab-sidebar-update-btn');
  assert.equal(btn.children[1].textContent, '检查仓库更新');
  assert.equal(btn.children[2].textContent, 'v1.3.6');

  for (const fn of btn.listeners.get('click') || []) fn();
  assert.equal(checkClicks, 1);

  stateListener({ type: 'checking for updates', version: null, currentLabVersion: '1.3.6' });
  assert.equal(btn.disabled, true);
  assert.equal(btn.children[1].textContent, '正在检查更新…');

  stateListener({ type: 'downloaded', version: 'v1.3.7', currentLabVersion: '1.3.6' });
  assert.equal(btn.disabled, false);
  assert.equal(btn.dataset.tone, 'available');
  assert.equal(btn.children[1].textContent, '发现新版本 v1.3.7');
  assert.equal(btn.children[2].textContent, '更新');

  stateListener({ type: 'ready', version: 'v1.3.7', currentLabVersion: '1.3.6' });
  assert.equal(btn.dataset.tone, 'ready');
  assert.equal(btn.children[1].textContent, '重启以更新 (v1.3.7)');
  assert.equal(btn.children[2].textContent, '就绪');
});
