export function sourceSignature(cue) {
  return [cue.start, cue.end, cue.text].join('|');
}

export class EditLedger extends EventTarget {
  constructor(storage, key = 'caption-buffer/edits') {
    super();
    this.storage = storage;
    this.key = key;
    this.rows = new Map();
    this.recording = null;
    try {
      const data = JSON.parse(storage.getItem(key) || '[]');
      for (const row of data) {
        if (typeof row.text === 'string') this.rows.set(row.key, row);
      }
    } catch {
      this.rows.clear();
    }
  }

  connect(recording) {
    this.recording = recording;
  }

  rowKey(id, track) {
    return [this.recording.volume, track, id].join('/');
  }

  textFor(id, track) {
    return this.recording ? this.rows.get(this.rowKey(id, track))?.text : undefined;
  }

  rowFor(id, track) {
    return this.recording ? this.rows.get(this.rowKey(id, track)) : undefined;
  }

  save(id, track, value, cue) {
    const text = value.trim();
    if (!this.recording || !id || !track || !text) return false;
    const previous = this.rowFor(id, track);
    const key = this.rowKey(id, track);
    this.rows.set(key, {
      key, cueId: id, track, text, volume: this.recording.volume, source: this.recording.id,
      original: cue?.sourceText ?? cue?.text ?? previous?.original ?? '',
      updated: new Date().toISOString()
    });
    this.publish();
    return true;
  }

  drop(id, track) {
    if (this.recording && this.rows.delete(this.rowKey(id, track))) this.publish();
  }

  publish() {
    try {
      this.storage.setItem(this.key, JSON.stringify([...this.rows.values()]));
    } catch {
      // The active tab can continue using its current draft.
    }
    this.dispatchEvent(new Event('change'));
  }

  forCurrent() {
    return [...this.rows.values()].filter((row) => row.volume === this.recording?.volume);
  }
}

// Word positions taken against the real recording. A mark is only trusted while
// the word it named is still the word at that place; a rewritten word or a cue
// whose own clock has moved makes the old point stale.
export class WordAnchorLedger extends EventTarget {
  constructor(storage, key = 'caption-buffer/words') {
    super();
    this.storage = storage;
    this.key = key;
    this.rows = new Map();
    this.recording = null;
    try {
      const data = JSON.parse(storage.getItem(key) || '[]');
      for (const row of data) {
        if (row && typeof row.key === 'string') this.rows.set(row.key, row);
      }
    } catch {
      this.rows.clear();
    }
  }

  connect(recording) {
    this.recording = recording;
  }

  // Positions follow a word across edits by its position in the source caption;
  // words inserted by an editor only have an index to hold on to.
  slotKey(index) {
    return `i${index}`;
  }

  storageKey(cueId, track, slot) {
    return [this.recording.volume, track, cueId, slot].join('/');
  }

  marksFor(cueId, track) {
    const prefix = [this.recording?.volume, track, cueId].join('/') + '/';
    const bySource = {};
    const byIndex = {};
    for (const [key, row] of this.rows) {
      if (!key.startsWith(prefix)) continue;
      if (Number.isInteger(row.sourceIndex)) bySource[row.sourceIndex] = row;
      else byIndex[this.slotKey(row.index)] = row;
    }
    return { bySource, byIndex };
  }

  record(cue, track, span, time) {
    if (!this.recording || !cue || !track || !Number.isFinite(time)) return null;
    const slot = Number.isInteger(span.sourceIndex) ? `s${span.sourceIndex}` : this.slotKey(span.index);
    const key = this.storageKey(cue.id, track, slot);
    const row = {
      key,
      cueId: cue.id,
      cueStart: cue.start,
      cueEnd: cue.end,
      track,
      index: span.index,
      sourceIndex: Number.isInteger(span.sourceIndex) ? span.sourceIndex : null,
      time,
      word: span.text,
      volume: this.recording.volume,
      source: this.recording.id,
      updated: new Date().toISOString()
    };
    this.rows.set(key, row);
    this.publish();
    return row;
  }

  drop(cueId, track, span) {
    const slot = Number.isInteger(span.sourceIndex) ? `s${span.sourceIndex}` : this.slotKey(span.index);
    if (this.rows.delete(this.storageKey(cueId, track, slot))) this.publish();
  }

  publish() {
    try {
      this.storage.setItem(this.key, JSON.stringify([...this.rows.values()]));
    } catch {
      // Keep the live registry usable even when storage is full or blocked.
    }
    this.dispatchEvent(new Event('change'));
  }

  forCurrent() {
    return [...this.rows.values()].filter((row) => row.volume === this.recording?.volume);
  }
}
