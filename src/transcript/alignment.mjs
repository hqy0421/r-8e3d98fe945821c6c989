import { containsTime } from '../media/time.mjs';

export { activeWord, wordPosition, wordSpans, wordsReliable } from './words.mjs';

export function shiftedCue(cue, offset, replacement, marks) {
  return {
    ...cue,
    start: cue.start + offset,
    end: cue.end + offset,
    words: (cue.words ?? []).map((time) => time + offset),
    sourceText: cue.text,
    text: replacement ?? cue.text,
    marks
  };
}

export function activeCaption(cues, time) {
  return cues.find((cue) => containsTime([cue.start, cue.end], time));
}

export function summarizeAlignment(points, texts) {
  const rows = points.map(({ cueId, transcriptTime, audioTime }) => ({
    cueId,
    label: texts.find((cue) => cue.id === cueId)?.text ?? cueId,
    transcriptTime,
    audioTime,
    error: audioTime - transcriptTime
  }));
  const peak = rows.reduce((biggest, row) => Math.max(biggest, Math.abs(row.error)), 0);
  const mean = rows.length ? rows.reduce((sum, row) => sum + row.error, 0) / rows.length : 0;
  return { rows, peak, mean, grade: rows.length === 0 ? '无参考点' : (peak <= 0.16 ? '已对齐' : '需要校调') };
}

export class Calibration extends EventTarget {
  constructor() {
    super();
    this.offset = 0;
    this.samples = new Map();
    this.recording = null;
  }

  connect(recording) {
    this.recording = recording;
    this.offset = 0;
    this.samples.clear();
    this.changed();
  }

  setSample(cueId, audioTime) {
    const reference = this.recording?.referencePoints.find((point) => point.cueId === cueId);
    if (!reference || !Number.isFinite(audioTime)) return;
    this.samples.set(cueId, {
      cueId,
      audioTime,
      transcriptTime: reference.transcriptTime,
      offset: audioTime - reference.transcriptTime
    });
    this.offset = audioTime - reference.transcriptTime;
    this.changed();
  }

  setOffset(amount) {
    if (!Number.isFinite(amount)) return;
    this.offset = Math.min(5, Math.max(-5, amount));
    this.changed();
  }

  reset() {
    this.samples.clear();
    this.setOffset(0);
  }

  changed() {
    this.dispatchEvent(new Event('change'));
  }

  snapshot() {
    return { offset: this.offset, samples: [...this.samples.values()] };
  }
}
