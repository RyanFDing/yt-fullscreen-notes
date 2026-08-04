/* Popup: configure the capture hotkey, and list every video that has notes with
   per-video markdown copy + download. */

const TITLES_KEY = "ytn:titles";
const CONFIG_KEY = "ytn:config";
const DEFAULT_CONFIG = { code: "KeyN", label: "N" };

// Pure helpers live in lib.js (loaded before this script) so they can be unit-tested.
const { fmt, sanitizeFilename, labelFor } = YTNLib;
const markdownFor = YTNLib.buildMarkdown;

function download(filename, text) {
  const blob = new Blob([text], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- hotkey config ----------

function applyConfigToUI(config) {
  document.getElementById("current-key").textContent = config.label;
  document.getElementById("hint-add").textContent = config.label;
  document.getElementById("hint-toggle").textContent = config.label;
}

function loadConfig(cb) {
  chrome.storage.local.get(CONFIG_KEY, (res) => {
    const c = res[CONFIG_KEY];
    cb(c && c.code ? { code: c.code, label: c.label || c.code } : { ...DEFAULT_CONFIG });
  });
}

function setupHotkeyControls() {
  const setBtn = document.getElementById("set-key");
  const resetBtn = document.getElementById("reset-key");
  let listening = false;

  loadConfig(applyConfigToUI);

  setBtn.addEventListener("click", () => {
    if (listening) return;
    listening = true;
    setBtn.textContent = "Press a key…";

    const onKey = (e) => {
      e.preventDefault();
      if (e.key === "Escape") {
        loadConfig(applyConfigToUI); // cancel, restore display
      } else {
        // Ignore lone modifier presses; wait for a real key.
        if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
        const config = { code: e.code, label: labelFor(e) };
        chrome.storage.local.set({ [CONFIG_KEY]: config });
        applyConfigToUI(config);
      }
      cleanup();
    };

    const cleanup = () => {
      listening = false;
      setBtn.textContent = "Change…";
      document.removeEventListener("keydown", onKey, true);
    };

    document.addEventListener("keydown", onKey, true);
  });

  resetBtn.addEventListener("click", () => {
    chrome.storage.local.set({ [CONFIG_KEY]: { ...DEFAULT_CONFIG } });
    applyConfigToUI(DEFAULT_CONFIG);
  });
}

// ---------- deletion ----------

// Remove one note. Matches by stable id when present, else by value. Removes the
// whole video key (and its title) when the last note is gone.
function deleteNote(videoId, note, cb) {
  const key = "ytn:" + videoId;
  chrome.storage.local.get(key, (res) => {
    const arr = (res[key] || []).filter((n) =>
      note.id ? n.id !== note.id : !(n.t === note.t && n.text === note.text && n.created === note.created)
    );
    if (arr.length) {
      chrome.storage.local.set({ [key]: arr }, cb);
    } else {
      deleteVideo(videoId, cb);
    }
  });
}

// Remove every note for a video, plus its title-map entry.
function deleteVideo(videoId, cb) {
  const key = "ytn:" + videoId;
  chrome.storage.local.remove(key, () => {
    chrome.storage.local.get(TITLES_KEY, (r) => {
      const map = r[TITLES_KEY] || {};
      delete map[videoId];
      chrome.storage.local.set({ [TITLES_KEY]: map }, cb);
    });
  });
}

// ---------- notes list ----------

function render() {
  chrome.storage.local.get(null, (all) => {
    const container = document.getElementById("videos");
    container.innerHTML = "";
    const titles = all[TITLES_KEY] || {};
    // Only per-video note lists are arrays; settings keys (ytn:titles, ytn:config,
    // ytn:inputPos, ytn:hidden, …) are objects/booleans and must be skipped.
    const keys = Object.keys(all).filter((k) => k.startsWith("ytn:") && Array.isArray(all[k]));

    if (!keys.length) {
      const e = document.createElement("div");
      e.className = "empty";
      e.textContent = "No notes yet. Open a YouTube video and press your capture key.";
      container.appendChild(e);
      return;
    }

    keys.forEach((key) => {
      const videoId = key.slice(4);
      const notes = (all[key] || []).slice().sort((a, b) => a.t - b.t);
      if (!notes.length) return;

      const title = titles[videoId] || videoId;

      const wrap = document.createElement("div");
      wrap.className = "video";

      const titleRow = document.createElement("div");
      titleRow.className = "video-title";

      const link = document.createElement("a");
      link.href = `https://www.youtube.com/watch?v=${videoId}`;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = `${title} (${notes.length})`;

      const actions = document.createElement("div");
      actions.className = "video-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.textContent = "Copy MD";
      copyBtn.setAttribute("aria-label", `Copy notes for ${title} as Markdown`);
      copyBtn.addEventListener("click", () => {
        navigator.clipboard.writeText(markdownFor(videoId, title, notes));
        copyBtn.textContent = "Copied!";
        setTimeout(() => (copyBtn.textContent = "Copy MD"), 1200);
      });

      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.textContent = "Download";
      dlBtn.setAttribute("aria-label", `Download notes for ${title} as a Markdown file`);
      dlBtn.addEventListener("click", () => {
        download(`notes-${sanitizeFilename(title)}.md`, markdownFor(videoId, title, notes));
      });

      // Two-click confirm so a whole video isn't wiped by accident.
      const delAllBtn = document.createElement("button");
      delAllBtn.type = "button";
      delAllBtn.textContent = "Delete all";
      delAllBtn.setAttribute("aria-label", `Delete all notes for ${title}`);
      delAllBtn.addEventListener("click", () => {
        if (delAllBtn.dataset.confirm === "1") {
          deleteVideo(videoId, render);
        } else {
          delAllBtn.dataset.confirm = "1";
          delAllBtn.textContent = "Sure?";
          setTimeout(() => {
            delAllBtn.dataset.confirm = "";
            delAllBtn.textContent = "Delete all";
          }, 2500);
        }
      });

      actions.appendChild(copyBtn);
      actions.appendChild(dlBtn);
      actions.appendChild(delAllBtn);
      titleRow.appendChild(link);
      titleRow.appendChild(actions);
      wrap.appendChild(titleRow);

      notes.forEach((n) => {
        const row = document.createElement("div");
        row.className = "note";
        const ts = document.createElement("span");
        ts.className = "ts";
        ts.textContent = fmt(n.t);
        const txt = document.createElement("span");
        txt.className = "note-text";
        txt.textContent = n.text;
        const del = document.createElement("button");
        del.type = "button";
        del.className = "note-del";
        del.textContent = "×";
        del.setAttribute("aria-label", `Delete note at ${fmt(n.t)}`);
        del.addEventListener("click", () => deleteNote(videoId, n, render));
        row.appendChild(ts);
        row.appendChild(txt);
        row.appendChild(del);
        wrap.appendChild(row);
      });

      container.appendChild(wrap);
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  setupHotkeyControls();
  render();
});
