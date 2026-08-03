const { test } = require("node:test");
const assert = require("node:assert/strict");
const lib = require("../../lib.js");

test("fmt: seconds under a minute", () => {
  assert.equal(lib.fmt(0), "0:00");
  assert.equal(lib.fmt(5), "0:05");
  assert.equal(lib.fmt(59), "0:59");
});

test("fmt: minutes and seconds", () => {
  assert.equal(lib.fmt(60), "1:00");
  assert.equal(lib.fmt(75), "1:15");
  assert.equal(lib.fmt(600), "10:00");
});

test("fmt: hours pad minutes and seconds", () => {
  assert.equal(lib.fmt(3600), "1:00:00");
  assert.equal(lib.fmt(3661), "1:01:01");
  assert.equal(lib.fmt(37205), "10:20:05");
});

test("fmt: floors fractional and clamps negatives/garbage", () => {
  assert.equal(lib.fmt(9.99), "0:09");
  assert.equal(lib.fmt(-5), "0:00");
  assert.equal(lib.fmt(NaN), "0:00");
  assert.equal(lib.fmt(undefined), "0:00");
});

test("sanitizeFilename: strips illegal characters", () => {
  assert.equal(lib.sanitizeFilename('a/b\\c:d*e?f"g<h>i|j'), "abcdefghij");
});

test("sanitizeFilename: falls back when empty or missing", () => {
  assert.equal(lib.sanitizeFilename(""), "youtube-notes");
  assert.equal(lib.sanitizeFilename(null), "youtube-notes");
  assert.equal(lib.sanitizeFilename('/\\:*?"<>|'), "youtube-notes");
});

test("sanitizeFilename: caps length at 120", () => {
  assert.equal(lib.sanitizeFilename("x".repeat(500)).length, 120);
});

test("makeId: unique and shaped", () => {
  const ids = new Set();
  for (let i = 0; i < 1000; i++) ids.add(lib.makeId());
  assert.equal(ids.size, 1000);
  assert.match([...ids][0], /^[a-z0-9]+-[a-z0-9]{5}$/);
});

test("buildMarkdown: heading, url, and note links", () => {
  const md = lib.buildMarkdown("VID123", "My Title", [
    { t: 5, text: "first" },
    { t: 75, text: "second" },
  ]);
  const lines = md.split("\n");
  assert.equal(lines[0], "# Notes — My Title");
  assert.equal(lines[2], "https://www.youtube.com/watch?v=VID123");
  assert.equal(lines[4], "- [0:05](https://www.youtube.com/watch?v=VID123&t=5s) first");
  assert.equal(lines[5], "- [1:15](https://www.youtube.com/watch?v=VID123&t=75s) second");
});

test("buildMarkdown: title falls back to video id", () => {
  const md = lib.buildMarkdown("VID123", "", []);
  assert.equal(md.split("\n")[0], "# Notes — VID123");
});

test("buildMarkdown: floors fractional timestamps in the &t= param", () => {
  const md = lib.buildMarkdown("V", "T", [{ t: 12.8, text: "x" }]);
  assert.match(md, /&t=12s\) x$/);
});

test("buildMarkdown: tolerates missing notes array", () => {
  assert.equal(lib.buildMarkdown("V", "T").split("\n").length, 4);
});

test("labelFor: single character keys upper-cased", () => {
  assert.equal(lib.labelFor({ key: "j", code: "KeyJ" }), "J");
  assert.equal(lib.labelFor({ key: "/", code: "Slash" }), "/");
});

test("labelFor: derives letter/digit from code when key isn't printable", () => {
  assert.equal(lib.labelFor({ key: "Unidentified", code: "KeyN" }), "N");
  assert.equal(lib.labelFor({ key: "Unidentified", code: "Digit4" }), "4");
});

test("labelFor: falls back to the raw code", () => {
  assert.equal(lib.labelFor({ key: "ArrowUp", code: "ArrowUp" }), "ArrowUp");
});
