/* Render assets/icon.svg to the PNG sizes Chrome needs (16/48/128).
 * Uses the Playwright Chromium that's already installed for e2e — no image
 * libraries required. Run: node scripts/make-icons.js */
const { chromium } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SIZES = [16, 48, 128];
const ROOT = path.join(__dirname, "..");

(async () => {
  const svg = fs.readFileSync(path.join(ROOT, "assets", "icon.svg"), "utf8");
  const outDir = path.join(ROOT, "icons");
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch();
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const sized = svg.replace('width="128" height="128"', `width="${size}" height="${size}"`);
    await page.setContent(`<!doctype html><body style="margin:0">${sized}</body>`);
    await page.locator("svg").screenshot({
      path: path.join(outDir, `icon${size}.png`),
      omitBackground: true,
    });
    await page.close();
  }
  await browser.close();
  console.log("Wrote icons/icon{16,48,128}.png");
})();
