const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// The fixture needs a ?v= param so the content script recognizes a video.
const FIXTURE_URL = pathToFileURL(path.join(__dirname, "fixture.html")).href + "?v=TESTVID";

test.beforeEach(async ({ page }) => {
  await page.goto(FIXTURE_URL);
  // The overlay initializes on a 500ms player-detection interval.
  await expect(page.locator(".ytn-panel")).toBeAttached();
  await page.locator("body").click(); // ensure the page (not the URL bar) has focus
});

test("the emulated player pauses on Space when no note field is focused", async ({ page }) => {
  await page.keyboard.press("Space");
  expect(await page.evaluate(() => window.__paused)).toBe(true);
});

test("capture hotkey saves a note, and spaces typed in it don't pause the video", async ({ page }) => {
  await page.evaluate(() => (window.__paused = false));

  await page.keyboard.press("n"); // open the capture box
  const input = page.locator(".ytn-input");
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();

  await page.keyboard.type("hello world from fullscreen"); // contains spaces
  await page.keyboard.press("Enter");

  // Note persisted with the spaced text intact.
  const notes = await page.evaluate(() => window.__store["ytn:TESTVID"]);
  expect(notes).toHaveLength(1);
  expect(notes[0].text).toBe("hello world from fullscreen");
  expect(notes[0].id).toBeTruthy();

  // The player never saw the spaces, so playback state is untouched.
  expect(await page.evaluate(() => window.__paused)).toBe(false);
  expect(await page.evaluate(() => window.__spaceCount)).toBe(0);

  // And the note shows up in the panel list.
  await page.keyboard.press("Shift+N");
  await expect(page.locator(".ytn-note .ytn-text")).toHaveText("hello world from fullscreen");
});

test("the note box can be dragged and its position is remembered", async ({ page }) => {
  await page.keyboard.press("n");
  const grip = page.locator(".ytn-grip");
  await expect(grip).toBeVisible();

  const before = await grip.boundingBox();
  await page.mouse.move(before.x + 5, before.y + 5);
  await page.mouse.down();
  await page.mouse.move(before.x + 205, before.y + 155, { steps: 8 });
  await page.mouse.up();

  const after = await grip.boundingBox();
  expect(Math.abs(after.x - before.x)).toBeGreaterThan(100);
  expect(Math.abs(after.y - before.y)).toBeGreaterThan(80);

  // Position was persisted to storage for next time.
  const pos = await page.evaluate(() => window.__store["ytn:inputPos"]);
  expect(pos).toBeTruthy();
  expect(typeof pos.left).toBe("number");
  expect(typeof pos.top).toBe("number");
});

test("Shift+H hides the overlay to a pill, and the pill brings it back", async ({ page }) => {
  // Open the panel.
  await page.keyboard.press("Shift+N");
  await expect(page.locator(".ytn-panel")).toBeVisible();

  // Hide everything.
  await page.keyboard.press("Shift+H");
  await expect(page.locator(".ytn-panel")).toBeHidden();
  const pill = page.locator(".ytn-pill");
  await expect(pill).toBeVisible();
  expect(await page.evaluate(() => window.__store["ytn:hidden"])).toBe(true);

  // Click the pill to restore + reopen the panel.
  await pill.click();
  await expect(pill).toBeHidden();
  await expect(page.locator(".ytn-panel")).toBeVisible();
});

test("edit and delete work from the panel", async ({ page }) => {
  // Seed a note through the UI.
  await page.keyboard.press("n");
  await page.keyboard.type("original");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+N"); // open panel

  // Edit it (row actions reveal on hover).
  await page.locator(".ytn-note").hover();
  await page.locator(".ytn-note .ytn-edit").click();
  const editInput = page.locator(".ytn-edit-input");
  await editInput.fill("edited note");
  await editInput.press("Enter");
  await expect(page.locator(".ytn-note .ytn-text")).toHaveText("edited note");
  expect(await page.evaluate(() => window.__store["ytn:TESTVID"][0].text)).toBe("edited note");

  // Delete it.
  await page.locator(".ytn-note").hover();
  await page.locator(".ytn-note .ytn-del").click();
  await expect(page.locator(".ytn-note")).toHaveCount(0);
  expect(await page.evaluate(() => window.__store["ytn:TESTVID"])).toBeUndefined();
});
