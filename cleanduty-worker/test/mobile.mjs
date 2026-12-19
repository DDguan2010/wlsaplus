// Run after npm run build:web from the root. Only the school server is simulated.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import sharp from 'sharp';
import { randomFillSync } from 'node:crypto';
import { boardFixture, sessionId, origin } from './fixture.mjs';

const build = fileURLToPath(new URL('../../dist/wlsaplus/browser/', import.meta.url));
const { mf } = await boardFixture('2025-03');
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 360, height: 760 },
    locale: 'zh-CN',
  });
  const page = await context.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() =>
    localStorage.setItem(
      'wlsaplus:settings',
      JSON.stringify({ language: 'zh-CN', color: 'purple', theme: 'dark' }),
    ),
  );
  const api = 'https://apiwlsaplus.02studio.xyz';
  let finishSession;
  const sessionGate = new Promise(resolve => { finishSession = resolve; });
  const uploadedBytes = [];
  let interrupt = true;
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin === api && url.pathname.startsWith('/api/cleanduty/')) {
      if (url.pathname.endsWith('/session')) await sessionGate;
      if (url.pathname.endsWith('/uploads') && req.method() === 'POST') {
        if (uploadedBytes.length === 1 && interrupt) {
          interrupt = false;
          return route.abort();
        }
        uploadedBytes.push(Buffer.from(req.postDataJSON().photo, 'base64').byteLength);
      }
      const response = await mf.dispatchFetch(req.url(), {
        method: req.method(),
        headers: await req.allHeaders(),
        body: req.postDataBuffer() ?? undefined,
      });
      return route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    if (url.origin === api) {
      const week =
        '<table id="tableStudentSchedMatrix"><tr><td class="scheduleClass1" name="attCell20260824">Math<br>Teacher<br>123<br>09:00 AM - 09:40 AM</td></tr></table>';
      if (url.pathname.endsWith('/guardian/home.html')) {
        await context.addCookies([
          {
            url: api,
            name: '__Host-wlsaplus_ps',
            value: sessionId,
            secure: true,
            httpOnly: true,
            sameSite: 'Strict',
          },
        ]);
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' },
        body: url.pathname.endsWith('myschedule.html') ? week : '<html></html>',
      });
    }
    if (url.origin !== origin) return route.abort();
    const file = extname(url.pathname) ? url.pathname : '/index.html';
    const type = {
      '.js': 'application/javascript',
      '.css': 'text/css',
      '.html': 'text/html',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
      '.json': 'application/json',
    }[extname(file)];
    return route.fulfill({ body: await readFile(join(build, file)), contentType: type });
  });
  await page.goto(origin + '/highlights');
  await page.getByRole('heading', { name: '属于我们的高光时刻' }).waitFor();
  await page.locator('.entry').first().waitFor();
  assert.equal(await page.locator('article').count(), 4);
  assert.equal(await page.locator('.bottom-nav').count(), 0);
  assert.equal(await page.locator('html').getAttribute('data-app-color'), 'purple');
  assert.match(await page.locator('html').getAttribute('class'), /dark-theme/);
  assert.equal(await page.getByRole('button', { name: '上传照片' }).count(), 0);
  await page.getByRole('button', { name: '上个月' }).click();
  await page.getByRole('button', { name: '下个月', disabled:false }).click();
  await page.getByRole('button', { name: '下个月', disabled:true }).waitFor();
  await page.getByRole('link', { name: '登录', exact: true }).click();
  await page.locator('input[formcontrolname=username]').fill('test-student');
  await page.locator('input[formcontrolname=password]').fill('test-password');
  await page.locator('button[type=submit]').click();
  await page.getByRole('progressbar', { name: '正在加载登录信息' }).waitFor();
  assert.equal(await page.getByRole('link', { name: '登录', exact: true }).count(), 0);
  finishSession();
  await page
    .locator('.account')
    .filter({ hasText: 'Ava Lin' })
    .waitFor({ timeout: 10000 })
    .catch(async (e) => {
      throw new Error(
        page.url() + ' ' + (await page.locator('body').innerText()) + ' ' + errors.join(' | '),
        { cause: e },
      );
    });
  assert.equal(new URL(page.url()).pathname, '/highlights');
  // A valid 12 MP image over the previous 32 MiB source limit.
  const source = await sharp(randomFillSync(Buffer.alloc(4000 * 3000 * 3)), {
    raw: { width: 4000, height: 3000, channels: 3 },
  }).png({ compressionLevel: 0 }).toBuffer();
  assert.ok(source.byteLength > 32 * 1024 * 1024);
  await page.getByRole('button', { name: '上传照片' }).nth(1).click();
  const small = await sharp({create:{width:600,height:400,channels:3,background:'#448899'}}).jpeg().toBuffer();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles([
    { name:'classroom.png', mimeType:'image/png', buffer:source },
    { name:'team.jpg', mimeType:'image/jpeg', buffer:small },
    { name:'award.jpg', mimeType:'image/jpeg', buffer:small },
  ]);
  await dialog.locator('input[type=text]').fill('Sports day');
  await dialog.locator('textarea').fill('Class 2 won the relay');
  await dialog.getByRole('button', { name: '发布相册' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(uploadedBytes.length, 0);
  await dialog.getByRole('button', { name: '第 1 张照片' }).click();
  await dialog.getByRole('button', { name: '将这份说明应用到所有照片' }).click();
  await dialog.getByRole('button', { name: '第 2 张照片' }).click();
  await dialog.locator('textarea').fill('Our team photo');
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth), true);
  await dialog.getByRole('button', { name: '发布相册' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(uploadedBytes.length, 1);
  await dialog.getByRole('button', { name: '发布相册' }).click();
  await page.getByText('Class 2 won the relay').waitFor();
  assert.equal(uploadedBytes.length, 3);
  assert.ok(uploadedBytes.every(n => n>0 && n<=512*1024));
  console.log('Photo compression (bytes):', source.byteLength, '->', uploadedBytes[0]);
  await page.getByRole('button', { name: '编辑相册' }).click();
  await dialog.locator('textarea').fill('Edited album');
  await dialog.getByRole('button', { name: '第 3 张照片' }).click();
  await dialog.getByRole('button', { name: '移除照片' }).click();
  await dialog.getByRole('button', { name: '保存相册' }).click();
  await page.getByText('Edited album').waitFor();
  assert.equal(uploadedBytes.length, 3);
  await page.getByRole('button', { name: '点赞', exact:true }).click();
  await page.getByRole('button', { name: '评论', exact: true }).click();
  await dialog.getByRole('button', { name:'下一张照片' }).click();
  await dialog.getByText('Our team photo').waitFor();
  await dialog.getByRole('button', { name:'上一张照片' }).click();
  await dialog.locator('textarea').fill('Looks good');
  await dialog.getByRole('button', { name: '发表评论' }).click();
  await dialog.getByText('Looks good').waitFor();
  assert.equal(await dialog.locator('.comment strong').innerText(), 'Ava Lin');
  const width = await dialog.locator('.preview').evaluate((el) => el.naturalWidth);
  assert.ok(width >= 1024 && width <= 1600);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.reload();
  await page.getByText('Edited album').waitFor();
  await page.getByRole('button', { name: '上个月' }).click();
  await page.getByRole('button', { name: '下个月',disabled:false }).waitFor();
  assert.equal(await page.locator('.edit').count(),0);
  await page.getByRole('button', { name: '下个月' }).click();
  await page.getByText('Edited album').waitFor();
  await page.locator('.cover img').evaluate(image => image.decode());
  assert.equal(await page.getByRole('link', { name: '工具' }).count(), 0);
  assert.equal(await page.getByText(/试运行/).count(), 0);
  await page.goto(origin + '/#/tools');
  await page.addLocatorHandler(page.locator('.notice-overlay button'), () => page.locator('.notice-overlay button').click());
  const lastTool = page.locator('.tool-list > :last-child');
  assert.match(await lastTool.innerText(), /属于我们的高光时刻\s*Beta/);
  await lastTool.click();
  await page.waitForURL(origin + '/highlights');
  await page.locator('.account').waitFor();
  await page.locator('.cover img').evaluate(image => image.decode());
  await page.getByRole('link', { name: 'Powered By WLSAplus' }).click();
  await page.waitForURL(origin + '/#/');
  await page.goto(origin + '/cleanduty');
  await page.waitForURL(origin + '/highlights');
  await page.getByText('Edited album').waitFor();
  await page.locator('.account').waitFor();
  await page.locator('.cover img').evaluate(image => image.decode());
  assert.deepEqual(errors, []);
  await page.unrouteAll({ behavior: 'wait' });
  console.log(
    'Mobile guest, real login UI with simulated PowerSchool, upload, edit, like, comment, image resolution, dark theme, language, Tools, refresh and footer passed.',
  );
} finally {
  await browser.close();
  await mf.dispose();
}
