import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';

const screens = [
  { label: 'small phone', width: 320, height: 568, touch: true },
  { label: 'compact Android', width: 360, height: 740, touch: true },
  { label: 'portrait phone', width: 390, height: 844, touch: true },
  { label: 'short landscape', width: 640, height: 320, touch: true },
  { label: 'portrait tablet', width: 768, height: 1024, touch: true },
  { label: 'laptop', width: 1280, height: 720, touch: false },
  { label: 'ultrawide monitor', width: 2560, height: 1080, touch: false },
];
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
async function fits(page: Page) {
  const dimensions = await page.evaluate(() => ({
    actual: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(dimensions.actual).toBeLessThanOrEqual(dimensions.viewport + 1);
}
async function hitbox(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const box = await control.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    return {
      x,
      y,
      width: r.width,
      height: r.height,
      hit: el.contains(document.elementFromPoint(x, y)),
      target: el.getAttribute('aria-label') ?? el.textContent?.trim(),
      covering: document
        .elementFromPoint(x, y)
        ?.closest('button, [role=status], dialog, nav')
        ?.outerHTML.slice(0, 190),
      inView: x >= 0 && x < innerWidth && y >= 0 && y < innerHeight,
    };
  });
  expect(box.inView, 'control center is on screen').toBe(true);
  expect(
    box.hit,
    `${box.target} center (${box.x}, ${box.y}) is intercepted by ${box.covering}`,
  ).toBe(true);
  return box;
}
async function activate(control: Locator, touch: boolean) {
  await hitbox(control);
  if (touch) await control.tap();
  else await control.click();
}
async function strike(page: Page, pad: Locator, touch: boolean) {
  const { x, y, width, height } = await hitbox(pad);
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(40);
  if (touch) {
    // Send a real held touch, including browser hit testing and pointer capture.
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, radiusX: 5, radiusY: 5, force: 0.7 }],
      });
      await expect(pad).toHaveClass(/lit/);
      await page.waitForTimeout(230);
    } finally {
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await session.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await expect(pad).toHaveClass(/lit/);
      await page.waitForTimeout(230);
    } finally {
      await page.mouse.up();
    }
  }
  await expect(pad).not.toHaveClass(/lit/);
}
async function recording(file: Download) {
  expect(await file.failure()).toBeNull();
  expect(file.suggestedFilename()).toMatch(/\.wav$/i);
  const bytes = await readFile((await file.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  let peak = 0,
    energy = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2) {
    const y = bytes.readInt16LE(i);
    peak = Math.max(peak, Math.abs(y));
    energy += y * y;
  }
  expect(peak).toBeGreaterThan(180);
  expect(energy / ((bytes.length - 44) / 2)).toBeGreaterThan(160);
  return {
    name: file.suggestedFilename(),
    digest: createHash('sha256').update(bytes).digest('hex'),
  };
}
async function download(page: Page, receipt: Locator, touch: boolean) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    activate(receipt.getByRole('link', { name: 'Download WAV', exact: true }), touch),
  ]);
  return recording(file);
}
for (const { label, width, height, touch } of screens) {
  test.describe(label, () => {
    test.use({
      viewport: { width, height },
      isMobile: touch,
      hasTouch: touch,
      deviceScaleFactor: touch ? 2 : 1,
      reducedMotion: 'reduce',
    });
    test('first play, audible recording, receipt recovery, handbook and demo remain reachable', async ({
      page,
    }) => {
      test.setTimeout(60000);
      await page.goto('/?workspace=legacy');
      expect(await page.evaluate(() => globalThis.isSecureContext)).toBe(true);
      await fits(page);
      await activate(button(page, 'Start audio'), touch);
      await expect(button(page, 'Audio on')).toBeVisible();
      await activate(button(page, 'Record WAV'), touch);
      await expect(button(page, 'Finish WAV')).toBeVisible();
      await activate(button(page, 'Pads'), touch);
      await strike(page, page.getByRole('button', { name: /^Pad 1,/ }), touch);
      await activate(button(page, 'Finish WAV'), touch);
      const receipt = page.getByRole('dialog', { name: 'Your WAV recording', exact: true });
      await expect(receipt).toBeVisible();
      await fits(page);
      const first = await download(page, receipt, touch);
      await activate(button(receipt, 'Close dialog'), touch);
      await page.reload();
      await activate(button(page, 'Project'), touch);
      await activate(button(page.getByRole('dialog', { name: 'Project desk' }), 'Last WAV'), touch);
      expect(await download(page, receipt, touch)).toEqual(first);
      await activate(button(receipt, 'Close dialog'), touch);
      const desk = page.getByRole('dialog', { name: 'Project desk' });
      if (await desk.isVisible()) await activate(button(desk, 'Close dialog'), touch);
      await activate(button(page, 'Learn'), touch);
      const lessons = page.getByRole('dialog', { name: /Learn CHROMAFORGE/i });
      await activate(button(lessons, 'Handbook'), touch);
      const book = page.getByRole('dialog', { name: 'Musician’s handbook' });
      await book.getByRole('searchbox', { name: 'Search handbook' }).fill('sustain');
      await expect(book.getByRole('article')).toContainText(/sustain/i);
      await fits(page);
      await activate(button(book, 'Close dialog'), touch);
      await activate(button(page, 'Studio'), touch);
      const studio = page.getByRole('region', { name: 'Multitrack studio' });
      await activate(button(studio, 'Load demo'), touch);
      await activate(button(studio, 'Launch Pulse'), touch);
      await expect(button(studio, 'Stop studio')).toBeEnabled();
      await activate(button(studio, 'Stop studio'), touch);
      await fits(page);
    });
  });
}

test('laptop keyboard reaches audio and navigates the project dialog without losing focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?workspace=legacy');
  const start = button(page, 'Start audio');
  for (let i = 0; i < 70 && !(await start.evaluate((e) => e === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await expect(start).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Audio on')).toBeVisible();
  const trigger = button(page, 'Project');
  await trigger.focus();
  await trigger.press('Enter');
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await expect(desk).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    expect(await desk.evaluate((e) => e.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(desk).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('a host denying MIDI shows the real embedding restriction and keeps touch instruments available', async ({
  page,
}) => {
  await page.route('**/restricted-midi-host', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/html', 'Permissions-Policy': 'midi=()' },
      body: '<!doctype html><title>Restricted host</title><iframe title="Instrument" allow="autoplay" style="position:fixed;inset:0;width:100%;height:100%;border:0" src="/?workspace=legacy"></iframe>',
    }),
  );
  await page.goto('/restricted-midi-host');
  const frame = page.frameLocator('iframe[title="Instrument"]');
  await frame.getByRole('button', { name: 'Connect MIDI', exact: true }).click();
  const panel = frame.getByRole('dialog', { name: 'MIDI connections' });
  await expect(panel.getByText(/blocked by this page.s permissions policy/i)).toBeVisible();
  const link = panel.getByRole('link', { name: /Open instrument in a new tab/ });
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('href', new URL('/?workspace=legacy', page.url()).href);
  await panel.getByRole('button', { name: 'Close dialog' }).click();
  await frame.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(frame.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await frame.getByRole('button', { name: 'Pads', exact: true }).click();
  await frame.getByRole('button', { name: /^Pad 1,/ }).click();
});
