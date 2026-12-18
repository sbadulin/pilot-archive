import { test, expect, type Page } from '@playwright/test';

// A PDF of blank sheets, enough for the reader to lay them out.
function blankPdf(pages: number) {
  const kids = Array.from({ length: pages }, (_, index) => `${index + 3} 0 R`).join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages} /Kids [${kids}] >>`,
    ...Array.from({ length: pages }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 1140] >>')];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${body}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
}

async function openPreview(page: Page, declaredPages: number) {
  await page.addInitScript(() => localStorage.setItem('pilot-adult-confirmed', '1'));
  const submission = { id: 'test-id', year: 1999, number: '10', serial: '0031', date: '1999-04-29', dateLabel: '29 апреля 1999 г.', filename: 'ПП №10(0031)-29.04.1999.pdf', pages: declaredPages, status: 'pending' };
  await page.route('**/api/admin/whoami', route => route.fulfill({ json: { email: 'curator@example.com', role: 'curator' } }));
  await page.route('**/api/admin/submissions', route => route.fulfill({ json: { submissions: [submission] } }));
  await page.route('**/api/admin/submissions/test-id/file', route => route.fulfill({ contentType: 'application/pdf', body: blankPdf(4) }));
  await page.goto('/#add');
  await page.getByRole('button', { name: 'Предпросмотр' }).click();
  return page.getByRole('dialog', { name: 'Предпросмотр заявки' });
}

test('curator previews a submission in the reader, as one strip', async ({ page }) => {
  const preview = await openPreview(page, 4);
  const address = page.url();
  await expect(preview.getByRole('button', { name: 'Лента', exact: true })).toHaveClass(/active/);
  await expect(preview.locator('.continuous-pages figure')).toHaveCount(4);
  await expect(preview.getByRole('alert')).toHaveCount(0);
  const strip = preview.locator('.sheet-viewport');
  const drawn = (index: number) => preview.locator('.continuous-pages canvas').nth(index).evaluate((canvas: HTMLCanvasElement) => canvas.width);
  await expect.poll(() => drawn(0)).toBeGreaterThan(100);
  // A plain wheel goes from page to page.
  await strip.hover();
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => strip.evaluate(element => element.scrollTop)).toBeGreaterThan(1000);
  await expect.poll(() => drawn(1)).toBeGreaterThan(100);
  await preview.locator('.thumbnails .thumbnail').nth(3).click();
  await expect.poll(() => drawn(3)).toBeGreaterThan(100);
  // The submission has no public address, so the page address stays the curator's.
  expect(page.url()).toBe(address);

  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Очередь заявок' })).toBeVisible();
});

test('preview shows every page of the file, not the number the sender declared', async ({ page }) => {
  const preview = await openPreview(page, 2);
  await expect(preview.locator('.continuous-pages figure')).toHaveCount(4);
  await expect(preview.locator('.thumbnails .thumbnail')).toHaveCount(4);
  await expect(preview.getByRole('alert')).toContainText('указано страниц: 2, а в файле их 4');
});
