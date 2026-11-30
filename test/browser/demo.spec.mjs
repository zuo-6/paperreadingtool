import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('the built-in demo opens offline, leads to the cited PDF page and saves an exportable note', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:4328\/)/, route => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: '体验示例论文' }).click();
  await expect(page.getByRole('heading', { name: '隔多久复习一次，记得更牢？' })).toBeVisible();
  await expect(page.locator('#library')).toBeHidden();
  await page.getByRole('button', { name: '展开论文库' }).click();
  await expect(page.locator('#library')).toBeVisible();
  await page.getByRole('button', { name: '收起论文库' }).click();

  const cite = page.locator('#conclusion').getByRole('button', { name: /第 6 页 · 图 3/ });
  await cite.click();
  const source = page.locator('#sourceDialog');
  await expect(source.locator('mark')).toContainText('best long-term retention is found');
  await source.getByRole('button', { name: '查看 PDF 原版' }).click();
  await expect(page.getByRole('spinbutton', { name: '跳转页码' })).toHaveValue('6');
  await expect(page.locator('#source-6 canvas')).toBeVisible();
  await page.getByRole('tab', { name: '解读' }).click();
  await cite.click();
  await source.getByRole('button', { name: '记入笔记' }).click();
  await expect(source.getByRole('status')).toHaveText('已保存引文和出处');
  await source.getByRole('button', { name: '查看笔记' }).click();
  await expect(page.locator('#reader .notebook-item')).toHaveCount(1);
  await expect(page.locator('#reader .notebook-item')).toContainText('第 6 页 · 图 3');

  await page.locator('#paperActions summary').click();
  await page.locator('#exportButton').click();
  const download = page.waitForEvent('download');
  await page.locator('#exportMarkdown').click();
  const markdown = await readFile(await (await download).path(), 'utf8');
  expect(markdown.split('## Notebook')[1]).toContain('第 6 页 · 图 3');
  expect(markdown).toContain('10.1371/journal.pone.0090656');
  await page.getByRole('button', { name: '关闭导出' }).click();

  await page.getByRole('link', { name: 'Paper Lens 首页' }).click();
  await page.getByRole('button', { name: '体验示例论文' }).click();
  await expect(page.locator('#paperCount')).toHaveText('1');
  await page.getByRole('tab', { name: '笔记' }).click();
  await expect(page.locator('#reader .notebook-item')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});
