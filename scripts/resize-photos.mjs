// Makes the small WebP copies the site serves (web/public/dishes/w) from the original photos. Run after adding a photo:
//   node scripts/resize-photos.mjs      (uses the installed Chrome through Playwright)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const from = 'web/public/dishes';
const to = `${from}/w`;
mkdirSync(to, { recursive: true });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage();
let bytes = 0;
for (const file of readdirSync(from).filter((f) => f.endsWith('.jpg'))) {
  const source = `data:image/jpeg;base64,${readFileSync(`${from}/${file}`).toString('base64')}`;
  for (const width of [360, 900]) {
    const out = await page.evaluate(async ([src, w]) => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = w; c.height = Math.round((img.height / img.width) * w);
      const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/webp', w > 400 ? 0.8 : 0.78).split(',')[1];
    }, [source, width]);
    const data = Buffer.from(out, 'base64'); bytes += data.length;
    writeFileSync(`${to}/${file.replace('.jpg', '')}-${width}.webp`, data);
  }
}
await browser.close();
console.log(`${readdirSync(to).length} files, ${Math.round(bytes / 1024)} KB`);
