import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TimelineWindow, mediaTime, positionLabel, selectedRange } from '../src/media/time.mjs';
import { pcmReadPlan, waveformBins } from '../src/media/waveform.mjs';
import { parseVTT, serializeVTT } from '../src/transcript/vtt.mjs';
import { EditLedger, WordAnchorLedger } from '../src/transcript/edits.mjs';
import { shiftedCue } from '../src/transcript/alignment.mjs';
import { wordPosition, wordSpans, wordsReliable } from '../src/transcript/words.mjs';
import { ListenLog } from '../src/bench/listen-log.mjs';
import { wavHeader } from '../src/server/pcm.mjs';
import { readWaveHeader } from '../src/handoff/receive.mjs';
import { summarizeTrace } from '../src/bench/trace.mjs';
import { parseByteRange } from '../src/server/ranges.mjs';

test('archive clocks and selection bounds', () => {
  assert.equal(mediaTime('01:02.50'), 62.5);
  assert.equal(positionLabel(59.999), '01:00.00');
  assert.deepEqual(selectedRange('01:02.5', '120', 84), { start: 62.5, end: 84 });
  assert.equal(selectedRange('9', '8', 14), null);
});

test('timeline zoom remains within the recording', () => {
  const window = new TimelineWindow(156);
  window.resize(8, 155);
  assert.equal(window.start, 148);
  assert.equal(window.atFraction(1.5), 156);
  window.pan(-0.5);
  assert.equal(window.start, 144);
  assert.deepEqual(window.ticks(), [144, 145, 146, 147, 148, 149, 150, 151, 152]);
});

test('PCM byte ranges and WAV frame counts agree', () => {
  const plan = pcmReadPlan(2, 2.75, 20, 48000);
  assert.equal(plan.byteEnd - plan.byteStart + 1, 72000);
  assert.equal(plan.frames, 36000);
  const header = new Uint8Array(wavHeader(plan.frames));
  assert.equal(readWaveHeader(header.buffer, 72044).duration, 0.75);
  const bins = waveformBins([-80, 32767, 0, -1000], 2);
  assert.equal(bins[0].to, 2);
  assert.ok(bins[0].rms > bins[1].rms);
});

test('subtitle serialization and basic voice metadata', () => {
  const cues = [{ id: 'a', start: 2, end: 3.225, speaker: '周', text: '馆藏交接' }];
  assert.deepEqual(parseVTT(serializeVTT(cues)), { cues, diagnostics: [] });
});

test('saved text survives a fresh ledger', () => {
  const items = new Map();
  const storage = {
    getItem: (key) => items.get(key),
    setItem: (key, value) => items.set(key, value)
  };
  const recording = { id: 'north-master', volume: 'north' };
  const editor = new EditLedger(storage);
  editor.connect(recording);
  assert.equal(editor.save('gate', 'zh', '  北门值守  '), true);
  const restored = new EditLedger(storage);
  restored.connect(recording);
  assert.equal(restored.textFor('gate', 'zh'), '北门值守');
  restored.drop('gate', 'zh');
  assert.equal(restored.forCurrent().length, 0);
});

test('complete seek and playing events yield timing durations', () => {
  const timing = summarizeTrace([
    { name: 'intent', ms: 3, seekId: 4, position: 61 },
    { name: 'settled', ms: 53, seekId: 4 },
    { name: 'waiting', ms: 71 },
    { name: 'playing', ms: 209 }
  ]);
  assert.equal(timing.seekTotal, 50);
  assert.equal(timing.worstWait, 138);
  assert.equal(timing.pendingSeeks, 0);
});

test('single, open ended and suffix HTTP ranges', () => {
  assert.deepEqual(parseByteRange('bytes=44-59', 100), { start: 44, end: 59, partial: true });
  assert.deepEqual(parseByteRange('bytes=88-', 100), { start: 88, end: 99, partial: true });
  assert.deepEqual(parseByteRange('bytes=-25', 100), { start: 75, end: 99, partial: true });
  assert.equal(parseByteRange('bytes=101-130', 100), null);
});

const gate = {
  id: 'gate', start: 1.2, end: 5.6, speaker: '周',
  text: '清早 我们 沿着 北门 进馆', sourceText: '清早 我们 沿着 北门 进馆',
  words: [1.2, 1.45, 2.7, 3, 4.85]
};

test('each word lights at its own recorded onset', () => {
  assert.equal(wordPosition(gate, 1.55).find((word) => word.active).text, '我们');
  assert.equal(wordPosition(gate, 1.44).find((word) => word.active).text, '清早');
  assert.equal(wordPosition(gate, 2.75).find((word) => word.active).text, '沿着');
  assert.equal(wordPosition(gate, 4.9).find((word) => word.active).text, '进馆');
  const spans = wordSpans(gate);
  assert.deepEqual(spans.map((span) => span.start), [1.2, 1.45, 2.7, 3, 4.85]);
});

test('tracks without a usable word clock leave every word unplaced', () => {
  const translated = { id: 'en', start: 1.2, end: 5.6, text: 'We entered the archive', words: [] };
  assert.equal(wordsReliable(translated), false);
  assert.deepEqual(wordSpans(translated).map((span) => span.start), [null, null, null, null]);
  const mismatched = { ...gate, words: [1.2, 1.45] };
  assert.equal(wordsReliable(mismatched), false);
});

test('rewritten words lose their anchor while unchanged words keep theirs', () => {
  const edited = shiftedCue(gate, 0, '清早 我们 沿 北门 进馆', { bySource: {}, byIndex: {} });
  const spans = wordSpans(edited);
  assert.deepEqual(spans.map((span) => span.text), ['清早', '我们', '沿', '北门', '进馆']);
  assert.equal(spans.find((span) => span.text === '沿').start, null);
  assert.equal(spans.find((span) => span.text === '进馆').start, 4.85);
});

test('a registered word point outlives a caption offset', () => {
  const marks = { bySource: { 1: { time: 1.5, word: '我们' } }, byIndex: {} };
  const shifted = shiftedCue(gate, 0.3, undefined, marks);
  const span = wordSpans(shifted).find((item) => item.text === '我们');
  assert.equal(span.start, 1.5);
  assert.equal(span.manual.word, '我们');
});

test('word checkpoints replay the word, not the sentence start', () => {
  class FakeSession extends EventTarget {
    constructor() {
      super();
      this.recording = { id: 'north-master' };
      this.mediaRevision = 1;
      this.seeks = [];
    }
    seek(time, origin) {
      this.seeks.push([time, origin]);
    }
  }
  const session = new FakeSession();
  const log = new ListenLog(session);
  const cue = shiftedCue(gate, 0, undefined, { bySource: {}, byIndex: {} });
  const span = wordSpans(cue).find((item) => item.text === '我们');
  const row = log.word(cue, span, 'zh');
  assert.equal(row.start, 1.45);
  const desk = { loaded: 'zh', cue: () => cue };
  assert.deepEqual(log.assess(row, desk), { state: 'ok', note: '', time: 1.45 });
  log.recall(row.key, desk);
  assert.deepEqual(session.seeks.at(-1), [1.45, 'checkpoint']);
});

test('a rewritten word tells the log its point needs retaking', () => {
  class FakeSession extends EventTarget {
    constructor() {
      super();
      this.recording = { id: 'north-master' };
      this.mediaRevision = 1;
    }
    seek() {}
  }
  const session = new FakeSession();
  const log = new ListenLog(session);
  const cue = shiftedCue(gate, 0, undefined, { bySource: {}, byIndex: {} });
  const span = wordSpans(cue).find((item) => item.text === '我们');
  const row = log.word(cue, span, 'zh');
  const edited = shiftedCue(gate, 0, '清早 诸位 沿着 北门 进馆', { bySource: {}, byIndex: {} });
  const verdict = log.assess(row, { loaded: 'zh', cue: () => edited });
  assert.equal(verdict.state, 'lost');
  assert.match(verdict.note, /重新取点/);
});

test('a checkpoint follows the word through a caption offset', () => {
  class FakeSession extends EventTarget {
    constructor() {
      super();
      this.recording = { id: 'north-master' };
      this.mediaRevision = 1;
    }
    seek() {}
  }
  const session = new FakeSession();
  const log = new ListenLog(session);
  const cue = shiftedCue(gate, 0, undefined, { bySource: {}, byIndex: {} });
  const span = wordSpans(cue).find((item) => item.text === '我们');
  const row = log.word(cue, span, 'zh');
  const shifted = shiftedCue(gate, 0.3, undefined, { bySource: {}, byIndex: {} });
  const verdict = log.assess(row, { loaded: 'zh', cue: () => shifted });
  assert.equal(verdict.state, 'shifted');
  assert.equal(verdict.time, 1.75);
  assert.match(verdict.note, /平移/);
});

test('registered word anchors survive a fresh ledger and track edits', () => {
  const items = new Map();
  const storage = {
    getItem: (key) => items.get(key),
    setItem: (key, value) => items.set(key, value)
  };
  const recording = { id: 'north-master', volume: 'north' };
  const ledger = new WordAnchorLedger(storage);
  ledger.connect(recording);
  const span = wordSpans({ ...gate, marks: undefined })[1];
  assert.ok(ledger.record(gate, 'zh', span, 1.5));
  const restored = new WordAnchorLedger(storage);
  restored.connect(recording);
  const marks = restored.marksFor('gate', 'zh');
  assert.equal(marks.bySource[1].time, 1.5);
  assert.equal(marks.bySource[1].word, '我们');
  const edited = shiftedCue(gate, 0, '清早 我们 沿 北门 进馆', marks);
  assert.deepEqual(wordSpans(edited).map((span) => span.start), [1.2, 1.5, null, 3, 4.85]);
});
