import { wordSpans } from '../transcript/words.mjs';

const DRIFT = 0.0005;

export class ListenLog extends EventTarget {
  constructor(session) {
    super();
    this.session = session;
    this.rows = [];
    this.serial = 0;
    session.addEventListener('intent', ({ detail }) => {
      if (['timeline', 'chapter', 'cue', 'waveform'].includes(detail.origin)) {
        this.append('position', { start: detail.target, via: detail.origin, seekId: detail.id, label: '远点已核听' });
      }
    });
    session.addEventListener('audition', ({ detail }) => {
      if (detail.state === 'started') {
        this.append('selection', { start: detail.start, end: detail.end, label: '区间已试听' });
      }
    });
  }

  append(type, fields) {
    const row = {
      key: `L${++this.serial}`,
      type,
      ...fields,
      recording: this.session.recording.id,
      revision: this.session.mediaRevision
    };
    this.rows.unshift(row);
    if (this.rows.length > 60) this.rows.pop();
    this.changed();
    return row;
  }

  // A word checkpoint belongs to the exact spoken word it was registered on:
  // store the word's own clock on the recording, the cue it came from, the word
  // text and the cue clock at that moment, so later we can tell whether the old
  // point still designates the same word.
  word(cue, span, track) {
    const start = Number.isFinite(span.start) ? span.start : cue.start;
    return this.append('word', {
      cueId: cue.id,
      cueStart: cue.start,
      cueEnd: cue.end,
      track,
      index: span.index,
      sourceIndex: span.sourceIndex,
      word: span.text,
      manual: Boolean(span.manual),
      start,
      label: `词位 · ${span.text}`
    });
  }

  current() {
    return this.rows.filter((row) => row.recording === this.session.recording?.id);
  }

  // Decide whether a checkpoint can still replay its word on the real recording.
  // The offset shift is the one case where the old point still names the same
  // audio: the word simply moved with the caption clock, so replay there.
  assess(row, desk) {
    if (row.type !== 'word') return { state: 'ok', note: '', time: row.start };
    if (row.track && desk?.loaded && row.track !== desk.loaded) {
      return { state: 'other-track', note: '原轨未展开，切回后可复听', time: row.start };
    }
    const cue = desk?.cue?.(row.cueId);
    if (!cue) return { state: 'lost', note: '句段已不在本轨，需重新取点', time: row.start };
    const spans = wordSpans(cue);
    // Follow the word by its place in the source caption first; inserted words
    // fall back to their displayed index.
    const span = Number.isInteger(row.sourceIndex)
      ? spans.find((item) => item.sourceIndex === row.sourceIndex)
      : spans[row.index];
    if (!span || (row.word && span.text !== row.word)) {
      return { state: 'lost', note: '原词已改写，记录需重新取点', time: row.start };
    }
    if (span.start === null) {
      return { state: 'lost', note: '该词已无可靠落点，需重新取点', time: row.start };
    }
    // Registered marks already live on the recording clock and never shift with
    // caption calibration; only track word clocks do.
    const drift = span.start - row.start;
    if (Math.abs(drift) > DRIFT) {
      const cueShifted = Math.abs(cue.start - (row.cueStart ?? cue.start)) > DRIFT;
      return {
        state: cueShifted ? 'shifted' : 'lost',
        note: cueShifted ? `随校调平移 ${signed(drift)}，复听按新落点` : '落点已变，记录需重新取点',
        time: span.start
      };
    }
    return { state: 'ok', note: '', time: span.start };
  }

  recall(key, desk) {
    const item = this.current().find((row) => row.key === key);
    if (!item) return null;
    const verdict = this.assess(item, desk);
    const target = verdict.state === 'lost' ? item.start : verdict.time;
    this.session.seek(target, 'checkpoint');
    return verdict;
  }

  remove(key) {
    this.rows = this.rows.filter((row) => row.key !== key);
    this.changed();
  }

  changed() {
    this.dispatchEvent(new Event('change'));
  }
}

function signed(drift) {
  const ms = Math.round(drift * 1000);
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}
