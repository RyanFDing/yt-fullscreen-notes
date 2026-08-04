/* Fullscreen Notes for YouTube — content script
 *
 * Key ideas:
 * - All UI is appended INTO #movie_player so it renders in fullscreen (only that
 *   element's subtree is shown when the player is fullscreen).
 * - Notes are stored per video id in chrome.storage.local under key "ytn:<videoId>".
 *   Each note has a stable id so edit/delete never rely on array position.
 * - A titles map ("ytn:titles") records each video's title for the popup + exports.
 * - The capture hotkey is configurable and stored under "ytn:config" as
 *   { code, label }. We match on KeyboardEvent.code (e.g. "KeyN") so Shift and
 *   keyboard layout can't corrupt matching. Toggle = Shift + the same key.
 *   Hotkeys are ignored while typing in any input/textarea/contenteditable so we
 *   don't hijack YouTube's search box or our own note fields.
 */

(function () {
  "use strict";

  const STORAGE_PREFIX = "ytn:";
  const TITLES_KEY = "ytn:titles";
  const CONFIG_KEY = "ytn:config";
  const INPUT_POS_KEY = "ytn:inputPos";
  const HIDDEN_KEY = "ytn:hidden";
  const DEFAULT_CONFIG = { code: "KeyN", label: "N" };

  let currentVideoId = null;
  let notes = [];
  let editingId = null; // id of the note currently being edited inline
  let config = { ...DEFAULT_CONFIG };
  let savedInputPos = null; // { left, top } within the player, or null for default
  let hidden = false; // "hidden mode": overlay collapsed to the pill for clean viewing
  let ui = null; // { panel, list, inputWrap, input, inputTs, toast, pill }

  // ---------- helpers ----------

  function getVideoId() {
    try {
      return new URL(location.href).searchParams.get("v");
    } catch (e) {
      return null;
    }
  }

  function getVideoEl() {
    return document.querySelector("#movie_player video") || document.querySelector("video");
  }

  function getPlayer() {
    return document.getElementById("movie_player");
  }

  function getVideoTitle() {
    return document.title.replace(/\s*-\s*YouTube\s*$/, "").trim();
  }

  // Pure helpers live in lib.js (loaded before this script) so they can be unit-tested.
  const { fmt, makeId, sanitizeFilename } = YTNLib;

  function storageKey(id) {
    return STORAGE_PREFIX + id;
  }

  function loadNotes(id, cb) {
    chrome.storage.local.get(storageKey(id), (res) => {
      const loaded = res[storageKey(id)] || [];
      // Migrate any pre-id notes so edit/delete can target them stably.
      let changed = false;
      loaded.forEach((n) => {
        if (!n.id) {
          n.id = makeId();
          changed = true;
        }
      });
      cb(loaded, changed);
    });
  }

  function saveNotes() {
    if (!currentVideoId) return;
    const id = currentVideoId;

    // No notes left: drop the video key and its title entry entirely, so we
    // don't leave empty records behind (matches the popup's deletion behavior).
    if (notes.length === 0) {
      chrome.storage.local.remove(storageKey(id));
      chrome.storage.local.get(TITLES_KEY, (res) => {
        const map = res[TITLES_KEY] || {};
        if (id in map) {
          delete map[id];
          chrome.storage.local.set({ [TITLES_KEY]: map });
        }
      });
      return;
    }

    chrome.storage.local.set({ [storageKey(id)]: notes });
    // Keep a title map so the popup and exports can show real titles.
    const title = getVideoTitle();
    if (title) {
      chrome.storage.local.get(TITLES_KEY, (res) => {
        const map = res[TITLES_KEY] || {};
        if (map[id] !== title) {
          map[id] = title;
          chrome.storage.local.set({ [TITLES_KEY]: map });
        }
      });
    }
  }

  function loadConfig(cb) {
    chrome.storage.local.get(CONFIG_KEY, (res) => {
      const c = res[CONFIG_KEY];
      config = c && c.code ? { code: c.code, label: c.label || c.code } : { ...DEFAULT_CONFIG };
      if (cb) cb();
    });
  }

  // ---------- UI ----------

  function buildUI() {
    const player = getPlayer();
    if (!player || player.querySelector(".ytn-panel")) return;

    // Toast (live region so screen readers announce saves).
    const toast = document.createElement("div");
    toast.className = "ytn-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    player.appendChild(toast);

    // Panel
    const panel = document.createElement("div");
    panel.className = "ytn-panel ytn-hidden";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Video notes");
    panel.setAttribute("tabindex", "-1");
    panel.innerHTML = `
      <div class="ytn-header">
        <h2 class="ytn-title" id="ytn-title">Notes</h2>
        <div class="ytn-header-actions">
          <button class="ytn-btn" type="button" data-act="copy" aria-label="Copy notes as Markdown">Copy MD</button>
          <button class="ytn-btn" type="button" data-act="download" aria-label="Download notes as a Markdown file">Download</button>
          <button class="ytn-btn" type="button" data-act="clear" aria-label="Delete all notes for this video">Clear</button>
          <button class="ytn-btn ytn-btn-icon" type="button" data-act="hide" aria-label="Hide notes overlay (Shift+H)" title="Hide overlay (Shift+H)">–</button>
          <button class="ytn-btn ytn-btn-icon" type="button" data-act="close" aria-label="Close notes panel">✕</button>
        </div>
      </div>
      <div class="ytn-list" role="list" aria-labelledby="ytn-title"></div>
    `;
    player.appendChild(panel);

    // Inline capture input
    const inputWrap = document.createElement("div");
    inputWrap.className = "ytn-input-wrap ytn-hidden";
    inputWrap.innerHTML = `
      <button class="ytn-grip" type="button" title="Drag to move" aria-label="Drag to move the note box">⠿</button>
      <span class="ytn-input-ts" aria-hidden="true">0:00</span>
      <label class="ytn-visually-hidden" for="ytn-capture-input">New note text</label>
      <input class="ytn-input" id="ytn-capture-input" type="text"
             placeholder="Type a note, Enter to save…" aria-describedby="ytn-capture-hint" />
      <span class="ytn-hint" id="ytn-capture-hint">Esc to cancel</span>
    `;
    player.appendChild(inputWrap);

    // "Notes" pill: the compact restore control shown while in hidden mode, so
    // the overlay can be brought back with a click even in fullscreen.
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "ytn-pill ytn-hidden";
    pill.innerHTML = `<span class="ytn-pill-dot" aria-hidden="true">✎</span> Notes`;
    pill.setAttribute("aria-label", "Show notes overlay (Shift+H)");
    player.appendChild(pill);

    ui = {
      panel,
      list: panel.querySelector(".ytn-list"),
      inputWrap,
      input: inputWrap.querySelector(".ytn-input"),
      inputTs: inputWrap.querySelector(".ytn-input-ts"),
      toast,
      pill,
    };

    // Header actions
    panel.querySelector('[data-act="close"]').addEventListener("click", () => togglePanel(false));
    panel.querySelector('[data-act="copy"]').addEventListener("click", copyMarkdown);
    panel.querySelector('[data-act="download"]').addEventListener("click", downloadMarkdown);
    panel.querySelector('[data-act="clear"]').addEventListener("click", clearAll);
    panel.querySelector('[data-act="hide"]').addEventListener("click", () => setHidden(true));
    pill.addEventListener("click", () => {
      setHidden(false);
      togglePanel(true);
    });

    // Note: keys typed in our fields (Enter/Esc + shielding from YouTube) are
    // handled centrally in onKeyDown on the window-capture phase, so nothing here.

    // Let the note box be dragged around by its grip.
    makeDraggable(inputWrap, inputWrap.querySelector(".ytn-grip"));
  }

  // ---------- dragging the note box ----------

  function applyInputPos(pos) {
    const player = getPlayer();
    if (!player || !ui) return;
    const prect = player.getBoundingClientRect();
    const w = ui.inputWrap.offsetWidth || 400;
    const h = ui.inputWrap.offsetHeight || 44;
    // Clamp inside the player — its size differs between windowed and fullscreen.
    const left = Math.max(0, Math.min(pos.left, prect.width - w));
    const top = Math.max(0, Math.min(pos.top, prect.height - h));
    ui.inputWrap.style.left = left + "px";
    ui.inputWrap.style.top = top + "px";
    ui.inputWrap.style.bottom = "auto";
    ui.inputWrap.style.transform = "none";
  }

  function resetInputPos() {
    if (!ui) return;
    ui.inputWrap.style.left = "";
    ui.inputWrap.style.top = "";
    ui.inputWrap.style.bottom = "";
    ui.inputWrap.style.transform = "";
  }

  function makeDraggable(el, handle) {
    if (!handle) return;
    let startX, startY, startLeft, startTop, dragging = false;

    handle.addEventListener("pointerdown", (e) => {
      const player = getPlayer();
      if (!player) return;
      const rect = el.getBoundingClientRect();
      const prect = player.getBoundingClientRect();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left - prect.left;
      startTop = rect.top - prect.top;
      el.style.left = startLeft + "px";
      el.style.top = startTop + "px";
      el.style.bottom = "auto";
      el.style.transform = "none";
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const player = getPlayer();
      if (!player) return;
      const prect = player.getBoundingClientRect();
      let nl = startLeft + (e.clientX - startX);
      let nt = startTop + (e.clientY - startY);
      nl = Math.max(0, Math.min(nl, prect.width - el.offsetWidth));
      nt = Math.max(0, Math.min(nt, prect.height - el.offsetHeight));
      el.style.left = nl + "px";
      el.style.top = nt + "px";
    });

    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
      savedInputPos = { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 };
      chrome.storage.local.set({ [INPUT_POS_KEY]: savedInputPos });
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  function showToast(msg) {
    if (!ui) return;
    ui.toast.textContent = msg;
    ui.toast.classList.add("ytn-show");
    clearTimeout(ui.toast._t);
    ui.toast._t = setTimeout(() => ui.toast.classList.remove("ytn-show"), 1400);
  }

  function togglePanel(force) {
    if (!ui) return;
    const show = typeof force === "boolean" ? force : ui.panel.classList.contains("ytn-hidden");
    ui.panel.classList.toggle("ytn-hidden", !show);
    if (show) {
      renderList();
      ui.panel.focus();
    }
  }

  // Reflect `hidden` in the DOM: a class on the player collapses the panel and
  // capture box (via CSS), and the restore pill shows only while hidden.
  function applyHidden() {
    const player = getPlayer();
    if (player) player.classList.toggle("ytn-overlay-hidden", hidden);
    if (ui) ui.pill.classList.toggle("ytn-hidden", !hidden);
  }

  function setHidden(val) {
    hidden = !!val;
    applyHidden();
    chrome.storage.local.set({ [HIDDEN_KEY]: hidden });
    if (hidden) {
      togglePanel(false);
      hideInput();
      showToast("Notes hidden · Shift+H to show");
    }
  }

  function openCapture() {
    if (!ui) return;
    const v = getVideoEl();
    const t = v ? v.currentTime : 0;
    ui.inputWrap.dataset.time = String(t);
    ui.inputTs.textContent = fmt(t);
    ui.input.value = "";
    ui.inputWrap.classList.remove("ytn-hidden");
    // Must be visible before measuring for the clamp.
    if (savedInputPos) applyInputPos(savedInputPos);
    else resetInputPos();
    ui.input.focus();
  }

  function hideInput() {
    if (!ui) return;
    ui.inputWrap.classList.add("ytn-hidden");
    ui.input.value = "";
    // Blur our field first: if we only tried to focus the player and that
    // element isn't focusable, focus would stay stuck on the (now hidden) input
    // and every hotkey after would be dead (and treated as "typing").
    ui.input.blur();
    const v = getVideoEl();
    if (v && v.focus) v.focus();
  }

  function commitNote(text) {
    text = (text || "").trim();
    if (!text) {
      hideInput();
      return;
    }
    const t = parseFloat(ui.inputWrap.dataset.time || "0");
    notes.push({ id: makeId(), t, text, created: Date.now() });
    notes.sort((a, b) => a.t - b.t);
    saveNotes();
    renderList();
    hideInput();
    showToast(`Saved @ ${fmt(t)}`);
  }

  function clearAll() {
    if (!notes.length) return;
    // Inline two-click confirm — a native confirm() would drop the user out of
    // fullscreen, which defeats the whole extension.
    const btn = ui.panel.querySelector('[data-act="clear"]');
    if (btn.dataset.confirm === "1") {
      notes = [];
      editingId = null;
      saveNotes();
      renderList();
      btn.dataset.confirm = "";
      btn.textContent = "Clear";
      showToast("All notes deleted");
      return;
    }
    btn.dataset.confirm = "1";
    btn.textContent = "Sure?";
    setTimeout(() => {
      btn.dataset.confirm = "";
      btn.textContent = "Clear";
    }, 2500);
  }

  function seekTo(t) {
    const v = getVideoEl();
    if (v) {
      v.currentTime = t;
      v.play && v.play();
    }
  }

  function startEdit(id) {
    editingId = id;
    renderList();
  }

  function saveEdit(id, value) {
    const n = notes.find((x) => x.id === id);
    if (n) {
      const text = (value || "").trim();
      if (!text) return; // ignore empty edits; use delete to remove
      n.text = text;
      saveNotes();
    }
    editingId = null;
    renderList();
    showToast("Note updated");
  }

  function cancelEdit() {
    editingId = null;
    renderList();
  }

  function deleteNote(id) {
    const i = notes.findIndex((x) => x.id === id);
    if (i !== -1) {
      notes.splice(i, 1);
      if (editingId === id) editingId = null;
      saveNotes();
      renderList();
    }
  }

  function renderList() {
    if (!ui) return;
    ui.list.innerHTML = "";
    if (!notes.length) {
      const empty = document.createElement("div");
      empty.className = "ytn-empty";
      empty.textContent = `No notes yet. Press ${config.label} to add one.`;
      ui.list.appendChild(empty);
      return;
    }

    let editInputEl = null;

    notes.forEach((n) => {
      const row = document.createElement("div");
      row.className = "ytn-note";
      row.setAttribute("role", "listitem");

      if (n.id === editingId) {
        // ---- edit mode ----
        row.classList.add("ytn-editing");

        const ts = document.createElement("span");
        ts.className = "ytn-ts ytn-ts-static";
        ts.textContent = fmt(n.t);

        const input = document.createElement("input");
        input.className = "ytn-edit-input";
        input.type = "text";
        input.value = n.text;
        input.dataset.editId = n.id; // read by onKeyDown to save the right note
        input.setAttribute("aria-label", "Edit note text");
        // Enter/Esc + key shielding are handled centrally in onKeyDown.

        const save = document.createElement("button");
        save.type = "button";
        save.className = "ytn-btn ytn-btn-sm";
        save.textContent = "Save";
        save.setAttribute("aria-label", "Save note");
        save.addEventListener("click", () => saveEdit(n.id, input.value));

        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "ytn-btn ytn-btn-sm";
        cancel.textContent = "Cancel";
        cancel.setAttribute("aria-label", "Cancel editing");
        cancel.addEventListener("click", cancelEdit);

        row.appendChild(ts);
        row.appendChild(input);
        row.appendChild(save);
        row.appendChild(cancel);
        editInputEl = input;
      } else {
        // ---- display mode ----
        const ts = document.createElement("button");
        ts.type = "button";
        ts.className = "ytn-ts";
        ts.textContent = fmt(n.t);
        ts.setAttribute("aria-label", `Jump to ${fmt(n.t)}`);
        ts.addEventListener("click", () => seekTo(n.t));

        const txt = document.createElement("span");
        txt.className = "ytn-text";
        txt.textContent = n.text;

        const actions = document.createElement("div");
        actions.className = "ytn-note-actions";

        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "ytn-icon-btn ytn-edit";
        edit.textContent = "✎";
        edit.setAttribute("aria-label", "Edit note");
        edit.addEventListener("click", () => startEdit(n.id));

        const del = document.createElement("button");
        del.type = "button";
        del.className = "ytn-icon-btn ytn-del";
        del.textContent = "×";
        del.setAttribute("aria-label", "Delete note");
        del.addEventListener("click", () => deleteNote(n.id));

        actions.appendChild(edit);
        actions.appendChild(del);

        row.appendChild(ts);
        row.appendChild(txt);
        row.appendChild(actions);
      }

      ui.list.appendChild(row);
    });

    if (editInputEl) {
      editInputEl.focus();
      editInputEl.select();
    }
  }

  function buildMarkdown() {
    return YTNLib.buildMarkdown(currentVideoId, getVideoTitle(), notes);
  }

  function copyMarkdown() {
    const md = buildMarkdown();
    navigator.clipboard.writeText(md).then(
      () => showToast("Markdown copied"),
      () => showToast("Copy failed")
    );
  }

  function downloadMarkdown() {
    if (!notes.length) {
      showToast("No notes to download");
      return;
    }
    const md = buildMarkdown();
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `notes-${sanitizeFilename(getVideoTitle() || currentVideoId)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Markdown downloaded");
  }

  // ---------- global hotkeys ----------

  function isTyping(el) {
    if (!el) return false;
    const tag = el.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      el.isContentEditable ||
      el.getAttribute("role") === "textbox"
    );
  }

  // Is the focused element one of OUR editable note fields?
  function isOurField(el) {
    return !!(el && ui && (el === ui.input || el.classList.contains("ytn-edit-input")));
  }

  function onKeyDown(e) {
    const active = document.activeElement;

    // Typing in our note fields: shield every key from YouTube's player (which
    // listens before us, in the capture phase) so e.g. Space types a space
    // instead of pausing the video. stopPropagation doesn't cancel the default
    // text insertion, so characters still land in the field.
    if (isOurField(active)) {
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        if (active === ui.input) commitNote(ui.input.value);
        else saveEdit(active.dataset.editId, active.value);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (active === ui.input) hideInput();
        else cancelEdit();
      }
      return; // never run hotkey logic while typing our notes
    }

    // Don't hijack keys while typing anywhere else (YouTube search, etc.).
    if (isTyping(active)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    // Capture key: add a note (or, with Shift, toggle the panel). Taking an
    // action reveals the overlay first if it was hidden.
    if (e.code === config.code) {
      e.preventDefault();
      e.stopPropagation();
      if (hidden) setHidden(false);
      if (e.shiftKey) togglePanel();
      else openCapture();
      return;
    }

    // Shift+H: hide the overlay, or restore it (and open the panel) if hidden.
    if (e.code === "KeyH" && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (hidden) {
        setHidden(false);
        togglePanel(true);
      } else {
        setHidden(true);
      }
    }
  }

  // Also shield keyup/keypress so nothing (autorepeat, keypress-based handlers)
  // leaks to the player while we type in a note field.
  function shieldOurFieldEvent(e) {
    if (isOurField(document.activeElement)) {
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    }
  }

  // ---------- lifecycle ----------

  function initForVideo() {
    const id = getVideoId();
    if (!id) return;
    currentVideoId = id;
    editingId = null;
    buildUI();
    applyHidden(); // reflect any persisted hidden-mode preference
    loadNotes(id, (loaded, migrated) => {
      notes = loaded;
      if (migrated) saveNotes(); // persist freshly-assigned ids
      renderList();
    });
  }

  // Live-update when the hotkey config changes from the popup.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[CONFIG_KEY]) {
      const c = changes[CONFIG_KEY].newValue;
      config = c && c.code ? { code: c.code, label: c.label || c.code } : { ...DEFAULT_CONFIG };
      renderList(); // refresh the empty-state hint
    }
    if (changes[HIDDEN_KEY]) {
      hidden = !!changes[HIDDEN_KEY].newValue;
      applyHidden();
    }
  });

  // YouTube is a SPA — watch for navigation between videos.
  document.addEventListener("yt-navigate-finish", () => {
    const id = getVideoId();
    if (id && id !== currentVideoId) {
      hideInput();
      togglePanel(false);
      initForVideo();
    }
  });

  // Window + capture phase so we run before YouTube's own key handlers, which
  // live on elements inside the player.
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", shieldOurFieldEvent, true);
  window.addEventListener("keypress", shieldOurFieldEvent, true);

  // Restore the saved note-box position and hidden-mode preference.
  chrome.storage.local.get([INPUT_POS_KEY, HIDDEN_KEY], (res) => {
    if (res[INPUT_POS_KEY]) savedInputPos = res[INPUT_POS_KEY];
    hidden = !!res[HIDDEN_KEY];
    if (ui) applyHidden();
  });

  // Load config first, then wait for the player to exist and init.
  loadConfig(() => {
    const waiter = setInterval(() => {
      if (getPlayer() && getVideoId()) {
        clearInterval(waiter);
        initForVideo();
      }
    }, 500);
  });
})();
