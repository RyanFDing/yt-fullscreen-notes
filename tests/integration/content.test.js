/* Integration tests for content.js: the overlay running inside a jsdom copy of
   YouTube's player, with a chrome.storage mock. Covers UI injection, the capture
   hotkey, note save/edit/delete, keyboard shielding, and live config updates. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { createChromeMock, readSource, runInWindow } = require("../helpers/mocks");

const PAGE = `<!DOCTYPE html><html><head><title>Cool Video - YouTube</title></head>
  <body><div id="movie_player"><video></video></div></body></html>`;

function setup(initialStore = {}) {
  const dom = new JSDOM(PAGE, {
    runScripts: "outside-only",
    url: "https://www.youtube.com/watch?v=VIDX",
    pretendToBeVisual: true,
  });
  const { window } = dom;

  // Give the <video> a deterministic time and no-op media methods (jsdom stubs
  // throw for play/pause).
  const video = window.document.querySelector("video");
  Object.defineProperty(video, "currentTime", { writable: true, value: 42 });
  video.play = () => {};
  video.pause = () => {};

  // Capture the player-detection interval callback and run it once after the
  // script finishes (invoking it inline would hit the `const waiter` TDZ).
  // Suppress the cosmetic deferred timers (toast auto-hide, etc.) so none dangle.
  let waiterFn = null;
  window.setInterval = (fn) => ((waiterFn = fn), 1);
  window.clearInterval = () => {};
  window.setTimeout = () => 0;
  window.clearTimeout = () => {};

  const chrome = createChromeMock(initialStore);
  window.chrome = chrome;
  window.YTNLib = require("../../lib.js");

  runInWindow(window, "content.js"); // IIFE registers the interval callback
  if (waiterFn) waiterFn(); // player + video are ready, so this initializes the UI

  const player = window.document.getElementById("movie_player");
  const els = {
    player,
    panel: player.querySelector(".ytn-panel"),
    inputWrap: player.querySelector(".ytn-input-wrap"),
    input: player.querySelector(".ytn-input"),
    list: player.querySelector(".ytn-list"),
    toast: player.querySelector(".ytn-toast"),
    video,
  };
  return { window, chrome, els };
}

function press(window, { code, key = "", shift = false, target } = {}) {
  (target || window).dispatchEvent(
    new window.KeyboardEvent("keydown", { code, key, shiftKey: shift, bubbles: true, cancelable: true })
  );
}

test("injects the overlay into #movie_player on init", () => {
  const { els } = setup();
  assert.ok(els.panel, "panel exists");
  assert.ok(els.inputWrap, "capture box exists");
  assert.ok(els.toast, "toast exists");
  assert.ok(els.inputWrap.querySelector(".ytn-grip"), "drag grip exists");
  assert.ok(els.panel.classList.contains("ytn-hidden"), "panel starts hidden");
});

test("loads and renders existing notes for the current video", () => {
  const { els } = setup({ "ytn:VIDX": [{ id: "x", t: 65, text: "hello", created: 1 }] });
  const row = els.list.querySelector(".ytn-note");
  assert.equal(row.querySelector(".ytn-ts").textContent, "1:05");
  assert.equal(row.querySelector(".ytn-text").textContent, "hello");
});

test("capture hotkey opens the input; Enter saves a timestamped note", () => {
  const { window, chrome, els } = setup();
  press(window, { code: "KeyN", key: "n" });
  assert.ok(!els.inputWrap.classList.contains("ytn-hidden"), "input is shown");
  assert.equal(window.document.activeElement, els.input, "input is focused");

  els.input.value = "a spaced note";
  press(window, { code: "Enter", key: "Enter", target: els.input });

  const saved = chrome.__store["ytn:VIDX"];
  assert.equal(saved.length, 1);
  assert.equal(saved[0].text, "a spaced note");
  assert.equal(saved[0].t, 42);
  assert.ok(saved[0].id, "note got a stable id");
  assert.equal(chrome.__store["ytn:titles"].VIDX, "Cool Video", "title recorded");
  assert.equal(els.list.querySelector(".ytn-text").textContent, "a spaced note");
});

test("Shift + capture key toggles the panel", () => {
  const { window, els } = setup({ "ytn:VIDX": [{ id: "x", t: 1, text: "n", created: 1 }] });
  assert.ok(els.panel.classList.contains("ytn-hidden"));
  press(window, { code: "KeyN", key: "N", shift: true });
  assert.ok(!els.panel.classList.contains("ytn-hidden"), "panel opened");
  press(window, { code: "KeyN", key: "N", shift: true });
  assert.ok(els.panel.classList.contains("ytn-hidden"), "panel closed");
});

test("keys typed in our field are shielded from the player, but other keys pass through", () => {
  const { window, els } = setup();
  const seen = [];
  window.document.addEventListener("keydown", (e) => seen.push(e.code), true);

  press(window, { code: "KeyN", key: "n" }); // open + focus input
  seen.length = 0;

  // Space while typing must NOT reach the player's document-level handler.
  press(window, { code: "Space", key: " ", target: els.input });
  assert.equal(seen.includes("Space"), false, "space was shielded");

  // A non-hotkey key with no field focused should propagate normally.
  els.input.blur();
  els.video.focus();
  press(window, { code: "KeyZ", key: "z", target: els.video });
  assert.equal(seen.includes("KeyZ"), true, "unrelated key reached the page");
});

test("editing a note in place updates storage and the list", () => {
  const { window, chrome, els } = setup({
    "ytn:VIDX": [{ id: "x", t: 10, text: "old text", created: 1 }],
  });
  els.list.querySelector(".ytn-edit").click(); // enter edit mode
  const editInput = els.list.querySelector(".ytn-edit-input");
  assert.ok(editInput, "edit input rendered");
  assert.equal(window.document.activeElement, editInput, "edit input focused");

  editInput.value = "new text";
  press(window, { code: "Enter", key: "Enter", target: editInput });

  assert.equal(chrome.__store["ytn:VIDX"][0].text, "new text");
  assert.equal(els.list.querySelector(".ytn-text").textContent, "new text");
});

test("deleting a note removes it from storage and the list", () => {
  const { chrome, els } = setup({
    "ytn:VIDX": [
      { id: "x", t: 1, text: "keep", created: 1 },
      { id: "y", t: 2, text: "drop", created: 2 },
    ],
  });
  const rows = els.list.querySelectorAll(".ytn-note");
  rows[1].querySelector(".ytn-del").click(); // delete "drop"

  assert.deepEqual(
    chrome.__store["ytn:VIDX"].map((n) => n.id),
    ["x"]
  );
  assert.equal(els.list.querySelectorAll(".ytn-note").length, 1);
  assert.equal(els.list.querySelector(".ytn-text").textContent, "keep");
});

test("Shift+H hides the overlay, shows the pill, and persists the preference", () => {
  const { window, chrome, els } = setup({ "ytn:VIDX": [{ id: "x", t: 1, text: "n", created: 1 }] });
  press(window, { code: "KeyN", key: "N", shift: true }); // open the panel first
  assert.ok(!els.panel.classList.contains("ytn-hidden"));

  press(window, { code: "KeyH", key: "H", shift: true }); // hide
  assert.ok(els.player.classList.contains("ytn-overlay-hidden"), "overlay collapsed");
  assert.ok(els.panel.classList.contains("ytn-hidden"), "panel closed");
  assert.ok(!els.player.querySelector(".ytn-pill").classList.contains("ytn-hidden"), "pill visible");
  assert.equal(chrome.__store["ytn:hidden"], true, "preference persisted");
});

test("Shift+H again restores the overlay and opens the panel", () => {
  const { window, els } = setup({ "ytn:hidden": true, "ytn:VIDX": [{ id: "x", t: 1, text: "n", created: 1 }] });
  assert.ok(els.player.classList.contains("ytn-overlay-hidden"), "starts hidden from stored pref");

  press(window, { code: "KeyH", key: "H", shift: true }); // show
  assert.ok(!els.player.classList.contains("ytn-overlay-hidden"), "overlay restored");
  assert.ok(!els.panel.classList.contains("ytn-hidden"), "panel opened");
  assert.ok(els.player.querySelector(".ytn-pill").classList.contains("ytn-hidden"), "pill hidden");
});

test("clicking the pill restores the overlay and opens the panel", () => {
  const { els } = setup({ "ytn:hidden": true, "ytn:VIDX": [{ id: "x", t: 1, text: "n", created: 1 }] });
  els.player.querySelector(".ytn-pill").click();
  assert.ok(!els.player.classList.contains("ytn-overlay-hidden"));
  assert.ok(!els.panel.classList.contains("ytn-hidden"), "panel opened from pill");
});

test("the header minimize button enters hidden mode", () => {
  const { window, chrome, els } = setup();
  press(window, { code: "KeyN", key: "N", shift: true }); // open panel
  els.panel.querySelector('[data-act="hide"]').click();
  assert.ok(els.player.classList.contains("ytn-overlay-hidden"));
  assert.equal(chrome.__store["ytn:hidden"], true);
});

test("pressing the capture key while hidden reveals the overlay and opens capture", () => {
  const { window, els } = setup({ "ytn:hidden": true });
  assert.ok(els.player.classList.contains("ytn-overlay-hidden"));
  press(window, { code: "KeyN", key: "n" }); // capture key
  assert.ok(!els.player.classList.contains("ytn-overlay-hidden"), "revealed");
  assert.ok(!els.inputWrap.classList.contains("ytn-hidden"), "capture box open");
});

test("live config change swaps which key opens capture", () => {
  const { window, chrome, els } = setup();
  chrome.storage.local.set({ "ytn:config": { code: "KeyJ", label: "J" } }); // fires onChanged

  press(window, { code: "KeyN", key: "n" }); // old key: no effect now
  assert.ok(els.inputWrap.classList.contains("ytn-hidden"), "N no longer opens capture");

  press(window, { code: "KeyJ", key: "j" }); // new key opens it
  assert.ok(!els.inputWrap.classList.contains("ytn-hidden"), "J opens capture");
  assert.match(
    setup({}).els.list.textContent,
    /Press N/,
    "default hint still references N in a fresh instance"
  );
});
