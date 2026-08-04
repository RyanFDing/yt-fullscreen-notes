/* Integration tests for popup.js: real DOM (jsdom) + a chrome.storage mock,
   exercising rendering, deletion, and hotkey configuration end-to-end. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { createChromeMock, readSource, runInWindow } = require("../helpers/mocks");

// Objects created inside the jsdom realm have a different Object.prototype, so
// deepStrictEqual rejects them; normalize before comparing.
const plain = (o) => JSON.parse(JSON.stringify(o));

// popup.html with its <script> tags stripped — we inject scripts manually so we
// can set up globals (chrome, clipboard) first.
const POPUP_HTML = readSource("popup.html").replace(/<script[\s\S]*?<\/script>/g, "");

function setup(initialStore = {}) {
  const dom = new JSDOM(POPUP_HTML, { runScripts: "outside-only", url: "https://popup.test/" });
  const { window } = dom;
  const chrome = createChromeMock(initialStore);
  window.chrome = chrome;

  let lastCopied = null;
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText: (t) => ((lastCopied = t), Promise.resolve()) },
  });

  window.YTNLib = require("../../lib.js");
  runInWindow(window, "popup.js");
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));

  return { window, chrome, getCopied: () => lastCopied };
}

const noteFixture = {
  "ytn:VID1": [
    { id: "a", t: 5, text: "first note", created: 1 },
    { id: "b", t: 65, text: "second note", created: 2 },
  ],
  "ytn:titles": { VID1: "Great Video" },
};

test("renders the empty state when there are no notes", () => {
  const { window } = setup({});
  assert.match(window.document.getElementById("videos").textContent, /No notes yet/);
});

test("ignores the titles and config keys when listing videos", () => {
  const { window } = setup({ "ytn:titles": { X: "y" }, "ytn:config": { code: "KeyN" } });
  assert.match(window.document.getElementById("videos").textContent, /No notes yet/);
});

test("ignores non-array settings keys (ytn:hidden, ytn:inputPos) when listing", () => {
  // Regression: these keys share the ytn: prefix but aren't note arrays, and
  // previously caused `(all[key]||[]).slice is not a function`.
  const { window } = setup({
    ...noteFixture,
    "ytn:hidden": true,
    "ytn:inputPos": { left: 12, top: 34 },
    "ytn:config": { code: "KeyN", label: "N" },
  });
  const videos = window.document.querySelectorAll(".video");
  assert.equal(videos.length, 1, "only the real video is listed");
  assert.equal(window.document.querySelector(".video-title a").textContent, "Great Video (2)");
});

test("renders a video using its stored title, note count, and rows", () => {
  const { window } = setup(noteFixture);
  const link = window.document.querySelector(".video-title a");
  assert.equal(link.textContent, "Great Video (2)");
  assert.equal(link.href, "https://www.youtube.com/watch?v=VID1");
  const rows = window.document.querySelectorAll(".note");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector(".ts").textContent, "0:05");
  assert.equal(rows[1].querySelector(".ts").textContent, "1:05");
});

test("Copy MD writes markdown for the video to the clipboard", () => {
  const { window, getCopied } = setup(noteFixture);
  window.document.querySelector('button[aria-label^="Copy notes"]').click();
  const md = getCopied();
  assert.match(md, /^# Notes — Great Video/);
  assert.match(md, /- \[0:05\]\(https:\/\/www\.youtube\.com\/watch\?v=VID1&t=5s\) first note/);
});

test("deleting one note updates storage and re-renders", () => {
  const { window, chrome } = setup(noteFixture);
  // Delete the first note.
  window.document.querySelector('.note button[aria-label="Delete note at 0:05"]').click();
  assert.deepEqual(
    chrome.__store["ytn:VID1"].map((n) => n.id),
    ["b"]
  );
  const rows = window.document.querySelectorAll(".note");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].querySelector(".ts").textContent, "1:05");
});

test("deleting the last note removes the video key and its title entry", () => {
  const { window, chrome } = setup({
    "ytn:VID1": [{ id: "only", t: 0, text: "solo", created: 1 }],
    "ytn:titles": { VID1: "Solo Video" },
  });
  window.document.querySelector('.note button[aria-label^="Delete note"]').click();
  assert.equal("ytn:VID1" in chrome.__store, false);
  assert.equal("VID1" in chrome.__store["ytn:titles"], false);
  assert.match(window.document.getElementById("videos").textContent, /No notes yet/);
});

test("Delete all requires a confirming second click", () => {
  const { window, chrome } = setup(noteFixture);
  const btn = window.document.querySelector('button[aria-label^="Delete all"]');

  btn.click(); // first click arms it, doesn't delete
  assert.equal(btn.textContent, "Sure?");
  assert.equal("ytn:VID1" in chrome.__store, true);

  btn.click(); // second click deletes
  assert.equal("ytn:VID1" in chrome.__store, false);
  assert.match(window.document.getElementById("videos").textContent, /No notes yet/);
});

test("configuring a new capture key stores it and updates the UI", () => {
  const { window, chrome } = setup(noteFixture);
  window.document.getElementById("set-key").click(); // begin recording
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", { code: "KeyJ", key: "j", bubbles: true })
  );
  assert.deepEqual(plain(chrome.__store["ytn:config"]), { code: "KeyJ", label: "J" });
  assert.equal(window.document.getElementById("current-key").textContent, "J");
  assert.equal(window.document.getElementById("hint-add").textContent, "J");
});

test("recording ignores lone modifier presses", () => {
  const { window, chrome } = setup({});
  window.document.getElementById("set-key").click();
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", { code: "ShiftLeft", key: "Shift", bubbles: true })
  );
  assert.equal("ytn:config" in chrome.__store, false); // still waiting for a real key
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", { code: "KeyK", key: "k", bubbles: true })
  );
  assert.deepEqual(plain(chrome.__store["ytn:config"]), { code: "KeyK", label: "K" });
});

test("Reset restores the default N key", () => {
  const { window, chrome } = setup({ "ytn:config": { code: "KeyJ", label: "J" } });
  window.document.getElementById("reset-key").click();
  assert.deepEqual(plain(chrome.__store["ytn:config"]), { code: "KeyN", label: "N" });
  assert.equal(window.document.getElementById("current-key").textContent, "N");
});
