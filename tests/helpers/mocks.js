/* Test doubles shared by the integration tests: a synchronous chrome.storage.local
   mock and helpers to load our non-module scripts into a jsdom window. */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");

// A faithful-enough chrome.storage.local with synchronous callbacks so tests
// don't need to await anything. Fires onChanged listeners on set/remove.
function createChromeMock(initial = {}) {
  const store = { ...initial };
  const listeners = [];

  const fire = (changes) => listeners.forEach((l) => l(changes, "local"));

  const local = {
    get(keys, cb) {
      const result = {};
      if (keys == null) {
        Object.assign(result, store);
      } else if (typeof keys === "string") {
        result[keys] = store[keys];
      } else if (Array.isArray(keys)) {
        keys.forEach((k) => (result[k] = store[k]));
      } else {
        Object.keys(keys).forEach((k) => (result[k] = k in store ? store[k] : keys[k]));
      }
      cb && cb(result);
    },
    set(obj, cb) {
      const changes = {};
      Object.keys(obj).forEach((k) => {
        changes[k] = { oldValue: store[k], newValue: obj[k] };
        store[k] = obj[k];
      });
      cb && cb();
      fire(changes);
    },
    remove(keys, cb) {
      const arr = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      arr.forEach((k) => {
        changes[k] = { oldValue: store[k], newValue: undefined };
        delete store[k];
      });
      cb && cb();
      fire(changes);
    },
  };

  return {
    __store: store,
    storage: { local, onChanged: { addListener: (l) => listeners.push(l) } },
  };
}

// Read one of the project's source files.
function readSource(name) {
  return fs.readFileSync(path.join(ROOT, name), "utf8");
}

// Run a project script inside a jsdom window (which is the global scope there).
function runInWindow(window, name) {
  const context = window; // jsdom's getInternalVMContext() global
  vm.runInContext(readSource(name), context, { filename: name });
}

module.exports = { createChromeMock, readSource, runInWindow, ROOT };
