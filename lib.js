/* Shared pure helpers for YouTube Fullscreen Notes.
 *
 * UMD-ish: exposes a `YTNLib` global (for the content script + popup, which load
 * this file first) and also exports via CommonJS (for the Node test runner).
 * No DOM or chrome APIs here — everything is pure and unit-testable. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.YTNLib = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Seconds -> "m:ss" or "h:mm:ss".
  function fmt(t) {
    t = Math.max(0, Math.floor(Number(t) || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  // Strip characters that are illegal in filenames; cap length; never empty.
  function sanitizeFilename(name) {
    return (name || "youtube-notes").replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 120) || "youtube-notes";
  }

  // Short, collision-resistant id for a note.
  function makeId() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  // Build the markdown export for a video's notes.
  function buildMarkdown(videoId, title, notes) {
    const base = `https://www.youtube.com/watch?v=${videoId}`;
    const heading = title || videoId;
    const lines = [`# Notes — ${heading}`, "", base, ""];
    (notes || []).forEach((n) => {
      lines.push(`- [${fmt(n.t)}](${base}&t=${Math.floor(n.t)}s) ${n.text}`);
    });
    return lines.join("\n");
  }

  // Friendly one-character-ish label for a KeyboardEvent-like { key, code }.
  function labelFor(e) {
    if (e.key && e.key.length === 1) return e.key.toUpperCase();
    const m = /^Key([A-Z])$/.exec(e.code) || /^Digit(\d)$/.exec(e.code);
    if (m) return m[1];
    return e.code;
  }

  return { fmt, sanitizeFilename, makeId, buildMarkdown, labelFor };
});
