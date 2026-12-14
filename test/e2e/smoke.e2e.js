'use strict';

/**
 * Smoke test of the real interface in a real browser (Playwright + Chromium, iPhone 13 screen).
 * NOT part of `npm test` (it needs a browser): run it by hand or in a separate CI job.
 *
 *   node test/e2e/smoke.e2e.js              (or: LOUPE_E2E=1 node --test test/e2e/smoke.e2e.js)
 *
 * Needs Playwright with Chromium (`npm i -D playwright && npx playwright install chromium`, or a
 * global install reachable through NODE_PATH). Nothing is installed by this file.
 *
 * It starts, and stops at the end, two local servers:
 *   - 127.0.0.1:4030  fake pictures (test/fixtures/e2e/fake-image-host.mjs, made-up brands, no person)
 *   - 127.0.0.1:3800  the real Loupe server in NODE_ENV=test, seeded with test/fixtures/e2e/snapshot.json
 * It never goes to the Internet. Ports can be changed with LOUPE_E2E_PORT and LOUPE_E2E_IMAGE_PORT
 * (then the snapshot must use the same image port: the default one is 4030).
 *
 * What it checks: home, list, one object from the first question to the message for the agency
 * (refused addresses: person page, short link, saved copy, search page, two addresses; the same shop in two countries counts
 * once; two shops make it ready), the mail link following the details, an object that shows a part
 * of a person (no picture, no search), a busy or absent server with a saved list, wrong addresses,
 * and on every screen: no JavaScript error, no CSP violation, text of at least 18 px and buttons of
 * at least 48 px.
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const test = require('node:test');

const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.LOUPE_E2E_PORT) || 3800;
const IMAGE_PORT = Number(process.env.LOUPE_E2E_IMAGE_PORT) || 4030;
const BASE = `http://127.0.0.1:${PORT}`;
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'e2e');

// A bare `node --test` must not start a browser by surprise: it needs LOUPE_E2E=1.
const wanted = process.env.LOUPE_E2E === '1' || (require.main === module && !process.env.NODE_TEST_CONTEXT);

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    console.error('Playwright is not installed: npm i -D playwright && npx playwright install chromium');
    process.exit(2);
    return null;
  }
}

function get(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, (response) => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
    request.setTimeout(1000, () => request.destroy(new Error('timeout')));
  });
}

async function portIsFree(port) {
  try {
    await get(`http://127.0.0.1:${port}/`);
    return false;
  } catch {
    return true;
  }
}

async function startServers() {
  for (const port of [PORT, IMAGE_PORT]) {
    if (!(await portIsFree(port))) throw new Error(`port ${port} is already used: stop what is listening there, or set LOUPE_E2E_PORT / LOUPE_E2E_IMAGE_PORT`);
  }
  const { startFakeImageHost } = await import(pathToFileURL(path.join(FIXTURES, 'fake-image-host.mjs')).href);
  const images = await startFakeImageHost({ port: IMAGE_PORT });
  const server = spawn(process.execPath, [path.join(ROOT, 'proxy', 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(PORT),
      LOUPE_SEED_SNAPSHOT: path.join(FIXTURES, 'snapshot.json'),
      LOUPE_TEST_IMAGE_HOST: `127.0.0.1:${IMAGE_PORT}`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  const stop = () => {
    images.close();
    if (!server.killed) server.kill('SIGTERM');
  };
  process.once('exit', stop);
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await get(`${BASE}/healthz`)) === 200) return stop;
    } catch { /* not ready yet */ }
    if (server.exitCode !== null) throw new Error(`the server stopped at start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  stop();
  throw new Error(`the server did not start:\n${output}`);
}

// ---------------------------------------------------------------- in-page checks

/** Text smaller than 18 px and targets smaller than 48 px, among what is visible on the screen. */
function audit() {
  const hidden = (el) => {
    if (el.closest('[hidden], .sr-only, script, style')) return true;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return true;
    const rect = el.getBoundingClientRect();
    return rect.width < 1 || rect.height < 1;
  };
  const describe = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`.slice(0, 70);
  const smallText = [];
  const smallTargets = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  let node;
  while ((node = walker.nextNode())) {
    const text = node.nodeValue.replace(/\s+/g, ' ').trim();
    const el = node.parentElement;
    if (!text || !el || seen.has(el) || hidden(el)) continue;
    seen.add(el);
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 17.99) smallText.push(`${describe(el)} ${size}px "${text.slice(0, 30)}"`);
  }
  for (const el of document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary')) {
    if (hidden(el) && !(el.type === 'checkbox' || el.type === 'radio')) continue;
    let rect = el.getBoundingClientRect();
    if ((el.type === 'checkbox' || el.type === 'radio') && el.labels?.[0]) {
      const labelRect = el.labels[0].getBoundingClientRect();
      if (labelRect.width * labelRect.height > rect.width * rect.height) rect = labelRect;
    }
    if (rect.width < 1 || rect.height < 1) continue;
    const inlineLink = el.tagName === 'A' && getComputedStyle(el).display === 'inline' && !el.classList.contains('btn');
    if (Math.min(rect.width, rect.height) < 47.5 && !inlineLink) smallTargets.push(`${describe(el)} ${Math.round(rect.width)}x${Math.round(rect.height)} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`);
  }
  return { smallText, smallTargets, overflow: document.documentElement.scrollWidth - window.innerWidth };
}

async function newVisitor(browser, devices, { language = 'en-US', permissions = [], phone = true } = {}) {
  const base = phone ? devices['iPhone 13'] : { viewport: { width: 1366, height: 768 } };
  const context = await browser.newContext({ ...base, locale: language, permissions });
  await context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(`JavaScript error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  const checkScreen = async (label) => {
    const result = await page.evaluate(audit);
    const csp = await page.evaluate(() => window.__csp);
    assert.deepEqual(csp, [], `${label}: CSP violations`);
    assert.deepEqual(result.smallText, [], `${label}: text under 18 px`);
    assert.deepEqual(result.smallTargets, [], `${label}: targets under 48 px`);
    assert.ok(result.overflow <= 1, `${label}: the page scrolls sideways (${result.overflow}px)`);
  };
  return { context, page, problems, checkScreen };
}

const text = (page) => page.locator('main').innerText();

// ---------------------------------------------------------------- the scenarios

async function main() {
  const { chromium, devices } = loadPlaywright();
  const stopServers = await startServers();
  const browser = await chromium.launch();
  const allProblems = [];
  try {
    await test('home and list: cards, new, possibly solved, a person is never shown', async () => {
      const { context, page, problems, checkScreen } = await newVisitor(browser, devices);
      await page.goto(`${BASE}/`);
      await page.getByRole('heading', { level: 1, name: 'Loupe' }).waitFor();
      assert.match(await text(page), /official agency/i, 'the safety promise names the only contact');
      assert.match(await text(page), /If you see something shocking, or a child in danger/);
      assert.match(await text(page), /112|911/);
      await checkScreen('home');
      await page.getByRole('link', { name: 'Start' }).click();
      await page.waitForSelector('.card');
      assert.equal(await page.locator('.card').count(), 18);
      await checkScreen('list');
      const sensitiveCard = page.locator('.card', { hasText: 'Tattoo' });
      assert.equal(await sensitiveCard.locator('img').count(), 0, 'no picture for an object that shows a person');
      assert.match(await sensitiveCard.innerText(), /Official page only/);
      assert.match(await page.locator('.card', { hasText: 'C56012024' }).innerText(), /Possibly solved/);
      // "pick one for me" never chooses a sensitive or a removed object
      for (let i = 0; i < 4; i += 1) {
        await page.goto(`${BASE}/#/list`);
        await page.getByRole('button', { name: 'Pick one for me' }).click();
        await page.waitForURL(/#\/o\//);
        assert.doesNotMatch(page.url(), /dhs-25-0010|europol-c56012024/);
      }
      // coming back from an object, the list is where the person left it
      await page.goto(`${BASE}/#/list`);
      await page.waitForSelector('.card');
      await page.evaluate(() => window.scrollTo(0, 1500));
      await page.waitForFunction(() => window.scrollY > 1000);
      const before = await page.evaluate(() => window.scrollY);
      // a click from the page itself: the test tool would scroll to the card first
      await page.evaluate(() => [...document.querySelectorAll('a.card, .card a')][4].click());
      await page.waitForURL(/#\/o\//);
      await page.waitForSelector('.sheet h1');
      await page.goBack();
      await page.waitForSelector('.card');
      await page.waitForFunction((from) => Math.abs(window.scrollY - from) < 80, before, { timeout: 5000 });
      // each screen has its own title (the tab name and the spoken page title)
      const titles = new Set();
      for (const hash of ['#/list', '#/how', '#/work', '#/o/dhs-25-0003', '#/o/dhs-25-0003/found']) {
        // a change of "#" is not a new page load: mark the heading on screen, then wait for the NEW screen
        // (a screen loads its code when it is first needed, which takes a moment)
        const target = `${BASE}/${hash}`;
        const moving = page.url() !== target; // the same address again changes nothing on screen
        if (moving) await page.evaluate(() => document.querySelectorAll('main h1, main h2').forEach((heading) => heading.setAttribute('data-old', '1')));
        await page.goto(target);
        await page.waitForSelector(moving ? 'main h1:not([data-old]), main h2:not([data-old])' : 'main h1, main h2');
        titles.add(await page.title());
      }
      assert.equal(titles.size, 5, [...titles].join(' | '));
      allProblems.push(...problems);
      await context.close();
    });

    await test('one object from the first question to the message, with refused addresses on the way', async () => {
      const { context, page, problems, checkScreen } = await newVisitor(browser, devices, { permissions: ['clipboard-read', 'clipboard-write'] });
      await page.goto(`${BASE}/#/o/dhs-25-0003`);
      await page.locator('label', { hasText: 'Writing or a logo' }).waitFor();
      assert.match(await text(page), /If you see something shocking/, 'help block on the object page');
      await checkScreen('object: see');
      await page.locator('label', { hasText: 'Writing or a logo' }).click();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.waitForURL(/\/tools$/);

      // tools: three buttons first, the others under "More tools"; a finger on the picture still scrolls
      await page.waitForSelector('.viewer-canvas');
      assert.equal(await page.locator('.viewer > .viewer-tools button:visible').count(), 3);
      assert.equal(await page.locator('.viewer-more .viewer-tools button:visible').count(), 0);
      assert.equal(await page.locator('.viewer-canvas').evaluate((el) => getComputedStyle(el).touchAction), 'pan-y');
      await page.getByRole('button', { name: /^Select a part/ }).click();
      await page.waitForSelector('.viewer-canvas.is-selecting'); // the picture owns the gesture only while a part is being chosen
      assert.equal(await page.locator('.viewer-canvas').evaluate((el) => getComputedStyle(el).touchAction), 'none');
      await page.getByRole('button', { name: /^Select a part/ }).click();
      await page.getByText('Search with words').click();
      const query = await page.locator('input[id^=query]').inputValue();
      assert.equal(query, 'Flag Tapestry', 'a plausible search from the title, no word of the police sentence');
      assert.doesNotMatch(query, /recogni|behind|hanging/i);
      await checkScreen('object: tools');
      // the line at the top leads to the help: what to do, the four emergency numbers, the hotlines
      await page.getByRole('button', { name: 'What to do' }).click();
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'help-box');
      const help = await page.locator('#help-box').innerText();
      assert.match(help, /do not save it, do not forward it, do not share it/i);
      for (const number of ['911', '112', '999', '000']) assert.ok(help.includes(number), number);
      await page.getByRole('button', { name: 'Next: note what I found' }).click();
      await page.waitForURL(/\/found$/);

      // clues: three refused addresses, one pasted with the button, one with a tracking tag
      const add = async (url) => {
        const field = page.locator('input[id^=clue-url]');
        await field.fill(url);
        await page.getByRole('button', { name: 'Next', exact: true }).click();
      };
      await page.getByRole('button', { name: 'Add a page I found' }).click();
      await checkScreen('clue: question 1');
      for (const [url, expected] of [
        ['https://www.instagram.com/someone/', /personal page/],
        ['https://bit.ly/3abcDEF', /short link/],
        ['https://web.archive.org/web/2020/https://shop.example/a', /saved or translated copy/],
        // a page of results is not a clue, and two addresses are never merged into one
        ['https://www.amazon.com/s?k=blue+lunch+box', /page of search results/],
        ['https://www.ebay.com/itm/1 https://www.ebay.com/itm/2', /only one address/],
        ['https://i.ebayimg.com/images/g/abc/s-l1600.jpg', /picture file/]
      ]) {
        await add(url);
        assert.match(await text(page), expected, url);
        assert.match(await page.locator('input[id^=clue-url]').inputValue(), /^https/, 'what was typed is kept');
      }
      await page.evaluate(() => navigator.clipboard.writeText('https://www.amazon.com/dp/B000123?tag=aff-20&ref=sr_1_1'));
      await page.getByRole('button', { name: 'Paste', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('input[id^=clue-url]').value.includes('amazon.com'));
      assert.match(await page.locator('input[id^=clue-url]').inputValue(), /amazon\.com\/dp\/B000123/);
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      const levels = await page.locator('input[name=level]').evaluateAll((inputs) => inputs.map((input) => input.value));
      assert.equal(levels[levels.length - 1], 'exact', 'the strongest claim comes last');
      await checkScreen('clue: question 2');
      await page.locator('label', { hasText: 'The very same object' }).click();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await checkScreen('clue: question 3');
      await page.getByRole('button', { name: 'Add this clue' }).click();
      assert.doesNotMatch(await text(page), /tag=aff|ref=sr/, 'tracking removed');

      // the same shop in another country counts once
      await page.getByRole('button', { name: 'Add another page' }).click();
      await add('https://www.amazon.co.uk/dp/B000123');
      await page.locator('label', { hasText: 'The very same object' }).click();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByRole('button', { name: 'Add this clue' }).click();
      await page.getByRole('button', { name: 'Next: check my clues' }).click();
      await page.waitForURL(/\/ready$/);
      await page.getByRole('heading', { name: 'Not enough yet' }).waitFor();
      assert.match(await text(page), /Not enough yet/);
      assert.match(await text(page), /come from the same website/);
      assert.doesNotMatch(await text(page), /different countries/);
      assert.match(await text(page), /Different websites: 1/);
      await checkScreen('ready: not enough');

      // a second shop makes it ready
      await page.getByRole('button', { name: /Add a clue|Keep looking/ }).first().click();
      await page.waitForURL(/\/(found|tools)$/);
      if (/tools$/.test(page.url())) {
        await page.goto(`${BASE}/#/o/dhs-25-0003/found`);
      }
      await page.getByRole('button', { name: 'Add another page' }).click();
      await add('https://www.ebay.com/itm/123456?mkevt=1&campid=5');
      await page.locator('label', { hasText: 'The very same object' }).click();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByRole('button', { name: 'Add this clue' }).click();
      await page.getByRole('button', { name: 'Next: check my clues' }).click();
      await page.getByRole('heading', { name: /strong enough to pass on/ }).waitFor();
      assert.match(await text(page), /strong enough to pass on/);
      assert.match(await text(page), /amazon\.com, ebay\.com/);
      await checkScreen('ready: yes');
      await page.getByRole('button', { name: 'Prepare my message' }).click();

      // the message: English, no French or "personal information" sentence, the mail link follows the details
      await page.waitForSelector('pre');
      const message = await page.locator('pre').innerText();
      assert.match(message, /Program: Identify2Protect \(DHS \/ HSI\)/);
      assert.match(message, /Object number: 25-0003/);
      assert.doesNotMatch(message, /États|Etats|personal information|clearly/);
      assert.doesNotMatch(message, /tag=aff|campid/);
      assert.match(message, /ebay\.com\/itm\/123456/);
      assert.match(await text(page), /official agency is the only one you may contact/);
      await checkScreen('report');
      const mail = page.getByRole('link', { name: /^Write to / });
      const before = await mail.getAttribute('href');
      assert.match(before, /^mailto:identify2protect@hsi\.dhs\.gov\?subject=/);
      await page.getByText('Add more details').click();
      await page.locator('input[id^=when]').fill('2021');
      assert.match(decodeURIComponent(await mail.getAttribute('href')), /When: 2021/);
      assert.notEqual(await mail.getAttribute('href'), before, 'the mail link is rebuilt');
      await page.locator('input[id^=where]').fill('call 505 555 0134');
      assert.match(await text(page), /phone number/);
      assert.doesNotMatch(await page.locator('pre').innerText(), /555/);
      await page.locator('input[id^=where]').fill('Lisbon, Portugal');
      assert.match(await page.locator('pre').innerText(), /Lisbon, Portugal/);
      allProblems.push(...problems);
      await context.close();
    });

    await test('an object that shows a part of a person: no picture, no search, only the official page', async () => {
      const { context, page, problems, checkScreen } = await newVisitor(browser, devices);
      const imageRequests = [];
      page.on('request', (request) => { if (/\/api\/objects\/dhs-25-0010\/image/.test(request.url())) imageRequests.push(request.url()); });
      for (const step of ['', '/tools', '/found', '/ready', '/report']) {
        await page.goto(`${BASE}/#/o/dhs-25-0010${step}`);
        await page.getByRole('heading', { level: 2, name: 'Please use the official page for this picture' }).waitFor();
        assert.equal(await page.locator('.viewer, canvas, textarea, input[type=radio]').count(), 0, `no tool on ${step || 'the first screen'}`);
        assert.equal(await page.locator('main img').count(), 0);
        assert.equal(await page.locator('a[href*="lens.google"], a[href*="bing.com"], a[href*="yandex"], a[href*="tineye"]').count(), 0);
        assert.match(await page.locator('a[href^="https://www.dhs.gov"]').first().getAttribute('href'), /dhs\.gov/);
      }
      await checkScreen('sensitive');
      await page.getByRole('link', { name: 'Choose another picture' }).click();
      await page.waitForURL(/#\/list/);
      assert.deepEqual(imageRequests, [], 'the picture is never even requested');
      allProblems.push(...problems);
      await context.close();
    });

    await test('a busy server and no connection: the saved list is shown, with the right sentence', async () => {
      const { context, page, problems } = await newVisitor(browser, devices);
      await page.goto(`${BASE}/#/list`);
      await page.waitForSelector('.card');
      await page.route('**/api/objects', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' }));
      await page.reload();
      await page.waitForSelector('.card');
      assert.match(await text(page), /server is busy/i);
      assert.doesNotMatch(await text(page), /No internet connection/);
      await page.unroute('**/api/objects');
      await page.route('**/api/objects', (route) => route.abort('internetdisconnected'));
      await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
      await page.reload();
      await page.waitForSelector('.card');
      assert.match(await text(page), /No internet connection/);
      assert.equal(await page.locator('.card').count(), 18, 'the saved list is still usable');
      allProblems.push(...problems.filter((line) => !/Failed to load resource|ERR_/.test(line)));
      await context.close();
    });

    await test('wrong addresses: a broken object address and an address without #', async () => {
      const { context, page, problems, checkScreen } = await newVisitor(browser, devices);
      await page.goto(`${BASE}/#/o/%E0%A4%A`);
      await page.getByRole('heading', { name: /We can.t find this picture/ }).waitFor();
      await checkScreen('not found');
      await page.goto(`${BASE}/#/o/does-not-exist`);
      await page.getByRole('heading', { name: /We can.t find this picture/ }).waitFor();
      // a deep address: the page still has its styles, its texts and its first screen
      const failed = [];
      page.on('requestfailed', (request) => failed.push(request.url()));
      page.on('response', (response) => { if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`); });
      await page.goto(`${BASE}/a/b`);
      await page.getByRole('heading', { level: 1, name: 'Loupe' }).waitFor();
      assert.ok(parseFloat(await page.locator('body').evaluate((el) => getComputedStyle(el).fontSize)) >= 18);
      assert.deepEqual(failed.filter((url) => !/favicon/.test(url)), []);
      await checkScreen('deep address');
      allProblems.push(...problems.filter((line) => !/status of 404/.test(line)));
      await context.close();
    });

    for (const [language, welcome] of [['fr-FR', /agence officielle/i], ['es-ES', /agencia oficial/i]]) {
      await test(`home, list and report keep working in ${language.slice(0, 2)} (phone and desktop)`, async () => {
        for (const phone of [true, false]) {
          const { context, page, problems, checkScreen } = await newVisitor(browser, devices, { language, phone });
          await page.goto(`${BASE}/`);
          await page.getByRole('heading', { level: 1, name: 'Loupe' }).waitFor();
          assert.match(await text(page), welcome);
          await checkScreen(`home ${language} ${phone ? 'phone' : 'desktop'}`);
          await page.goto(`${BASE}/#/list`);
          await page.waitForSelector('.card');
          await checkScreen(`list ${language} ${phone ? 'phone' : 'desktop'}`);
          await page.goto(`${BASE}/#/o/dhs-25-0003`);
          await page.locator('input[type=radio]').first().waitFor();
          await checkScreen(`object ${language} ${phone ? 'phone' : 'desktop'}`);
          allProblems.push(...problems);
          await context.close();
        }
      });
    }

    await test('no JavaScript error and no console error during the whole run', async () => {
      assert.deepEqual(allProblems, []);
    });
  } finally {
    await browser.close();
    stopServers();
  }
}

if (wanted) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
} else {
  test('browser smoke test (skipped: run `node test/e2e/smoke.e2e.js` or set LOUPE_E2E=1)', { skip: true }, () => {});
}
