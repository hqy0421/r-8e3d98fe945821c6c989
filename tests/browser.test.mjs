import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openChromium } from './chromium.mjs';
import { openServer } from './local.mjs';

test('built workbench plays a real recording, seeks and assembles a reviewable handoff', { timeout: 40000 }, async (t) => {
  const siteRoot = fileURLToPath(new URL('../dist/', import.meta.url));
  const archive = await openServer({ siteRoot });
  t.after(archive.close);
  const browser = await openChromium();
  t.after(browser.close);
  const { cdp } = browser;
  await cdp.enable();
  await cdp.go(archive.url + '/');
  await cdp.until(`document.querySelector('#track-state').dataset.loaded === 'zh' && document.querySelector('#audio').readyState >= 1`);
  await cdp.value('#profile', 'direct');
  await cdp.until(`document.querySelector('#audio').currentSrc.includes('line=direct') && document.querySelector('#audio').readyState >= 2`);
  await cdp.click('[data-chapter="labels"]');
  await cdp.until(`Math.abs(document.querySelector('#audio').currentTime - 31.45) < 0.01 && !document.querySelector('#audio').seeking`);
  await cdp.until(`document.querySelector('#active-caption').textContent.includes('标签')`);
  await cdp.click('#play');
  await cdp.until(`document.querySelector('#audio').currentTime > 31.55`);
  await cdp.click('#pause');
  await cdp.click('#wave-load');
  await cdp.until(`document.querySelector('#wave-info').textContent.includes('64 个采样格')`);
  await cdp.value('#in-point', '31', 'input');
  await cdp.value('#out-point', '33', 'input');
  await cdp.click('#handoff-open');
  await cdp.click('#handoff-prepare');
  await cdp.until(`document.querySelector('#handoff-state').textContent === '交接文件可下载'`);
  const receipt = await cdp.evaluate(`document.querySelector('#receipt-fields').textContent`);
  assert.match(receipt, /CB-NORTH\/A/);
  assert.match(receipt, /96000/);
  assert.ok(cdp.responses.some(({ response }) => response.status === 206 && response.url.includes('use=waveform')));
  assert.ok(cdp.responses.some(({ response }) => response.status === 206 && response.url.includes('use=clip')));
  assert.equal(cdp.errors.length, 0, JSON.stringify(cdp.errors));
});

test('word highlighting follows the recording and log checkpoints replay the word', { timeout: 40000 }, async (t) => {
  const siteRoot = fileURLToPath(new URL('../dist/', import.meta.url));
  const archive = await openServer({ siteRoot });
  t.after(archive.close);
  const browser = await openChromium();
  t.after(browser.close);
  const { cdp } = browser;
  await cdp.enable();
  await cdp.go(archive.url + '/');
  await cdp.until(`document.querySelector('#track-state').dataset.loaded === 'zh' && document.querySelector('#audio').readyState >= 1`);
  await cdp.value('#profile', 'direct');
  await cdp.until(`document.querySelector('#audio').currentSrc.includes('line=direct') && document.querySelector('#audio').readyState >= 2`);

  // Land between the first two spoken words: the second word must light, not the
  // sentence's first word.
  await cdp.value('#jump-time', '1.55');
  await cdp.evaluate(`document.querySelector('#jump-form').requestSubmit()`);
  await cdp.until(`Math.abs(document.querySelector('#audio').currentTime - 1.55) < 0.02 && !document.querySelector('#audio').seeking`);
  await cdp.until(`document.querySelector('#active-caption .word.active')?.textContent === '我们'`);

  // Register the word at its own onset, then move away and recall it. The log must
  // return to the word, not to the sentence start.
  await cdp.evaluate(`document.querySelector('#active-caption .word.active').click()`);
  await cdp.until(`document.querySelector('#listen-log [data-type="word"]') !== null`);
  const stored = await cdp.evaluate(`(() => {
    const li = document.querySelector('#listen-log [data-type="word"]');
    return { state: li.dataset.state, start: Number(li.dataset.start) };
  })()`);
  assert.equal(stored.state, 'ok');
  assert.ok(Math.abs(stored.start - 1.55) < 0.02, `word checkpoint at ${stored.start}`);
  await cdp.value('#jump-time', '3.0');
  await cdp.evaluate(`document.querySelector('#jump-form').requestSubmit()`);
  await cdp.until(`Math.abs(document.querySelector('#audio').currentTime - 3.0) < 0.02 && !document.querySelector('#audio').seeking`);
  await cdp.click('#listen-log [data-type="word"] [data-recall]');
  await cdp.until(`Math.abs(document.querySelector('#audio').currentTime - ${stored.start}) < 0.02 && !document.querySelector('#audio').seeking`);

  // Rewriting the word leaves the old checkpoint without a trustworthy word.
  await cdp.evaluate(`document.querySelector('[data-cue-id="gate"]').click()`);
  await cdp.value('#correction-text', '清早 诸位 沿着 北门 进馆', 'input');
  await cdp.click('#correction-save');
  await cdp.until(`document.querySelector('#listen-log [data-type="word"]')?.dataset.state === 'lost'`);
  const note = await cdp.evaluate(`document.querySelector('#listen-log .log-note')?.textContent ?? ''`);
  assert.match(note, /重新取点/);
  assert.equal(cdp.errors.length, 0, JSON.stringify(cdp.errors));
});
