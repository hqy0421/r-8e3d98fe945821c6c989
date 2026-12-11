export function tokenize(text) {
  return typeof text === 'string' && text.trim() ? text.trim().split(/\s+/) : [];
}

// Longest-common-subsequence alignment of the caption track's original words with
// the proofread text. Only identical words inherit an anchor; inserted or rewritten
// words are left without one until someone registers a fresh position.
function alignTokens(source, edited) {
  const rows = source.length;
  const columns = edited.length;
  const lengths = Array.from({ length: rows + 1 }, () => new Uint16Array(columns + 1));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      lengths[i][j] = source[i] === edited[j]
        ? lengths[i + 1][j + 1] + 1
        : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const mapping = new Array(columns).fill(null);
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (source[i] === edited[j]) {
      mapping[j] = i;
      i++;
      j++;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) i++;
    else j++;
  }
  return mapping;
}

// A caption track's own word clock is usable when it carries exactly one finite,
// ordered anchor per source word, all inside the cue. Anything else (translated
// tracks, field shorthand, edited drafts) has no trustworthy timings.
export function wordsReliable(cue) {
  const source = tokenize(cue.sourceText ?? cue.text);
  const anchors = Array.isArray(cue.words) ? cue.words : [];
  if (!source.length || anchors.length !== source.length) return false;
  return anchors.every((time, index) => Number.isFinite(time) &&
    time >= cue.start - 0.0005 && time <= cue.end + 0.0005 &&
    (index === 0 || time >= anchors[index - 1]));
}

function markFor(marks, span) {
  if (!marks) return null;
  const candidates = [];
  if (Number.isInteger(span.sourceIndex) && marks.bySource) candidates.push(marks.bySource[span.sourceIndex]);
  if (marks.byIndex) candidates.push(marks.byIndex[`i${span.index}`]);
  return candidates.find((mark) => mark && Number.isFinite(mark.time) && (!mark.word || mark.word === span.text)) ?? null;
}

// Build per-word spans for what is actually displayed. A span is placed once it
// has a concrete start on the recording: either from the track's own word clock
// or from a manually registered position. Everything else stays unplaced, which
// is how the proofing desk tells verified words from words still without a
// reliable landing point.
export function wordSpans(cue) {
  const tokens = tokenize(cue.text);
  const source = tokenize(cue.sourceText ?? cue.text);
  const reliable = wordsReliable(cue);
  const mapping = reliable ? alignTokens(source, tokens) : tokens.map(() => null);
  const anchors = reliable ? cue.words : [];
  const spans = tokens.map((text, index) => {
    const sourceIndex = mapping[index];
    const anchored = sourceIndex !== null && sourceIndex < anchors.length;
    return {
      text,
      index,
      sourceIndex,
      track: anchored,
      manual: null,
      start: anchored ? anchors[sourceIndex] : null,
      end: null
    };
  });
  for (const span of spans) {
    const mark = markFor(cue.marks, span);
    if (mark) {
      span.manual = mark;
      // A registered point is already stored as a time on the recording, so it
      // stands even when the caption clock is later offset for calibration.
      span.start = mark.time;
    }
  }
  // Keep placements in speaking order. A mark that lands before an earlier word
  // cannot describe a later word's onset, so it is treated as unplaced rather
  // than allowing a word to light backwards.
  let floor = -Infinity;
  for (const span of spans) {
    if (span.start === null) continue;
    if (span.start < floor) {
      span.start = null;
      span.manual = span.manual ? { ...span.manual, conflict: true } : null;
      continue;
    }
    floor = span.start;
  }
  for (let index = 0; index < spans.length; index++) {
    if (spans[index].start === null) continue;
    const next = spans.slice(index + 1).find((span) => span.start !== null);
    spans[index].end = next ? next.start : cue.end;
  }
  return spans;
}

export function activeWord(spans, time) {
  let active = null;
  for (const span of spans) {
    if (span.start !== null && span.start <= time && time < (span.end ?? Infinity)) active = span;
  }
  return active;
}

export function wordPosition(cue, time) {
  const spans = wordSpans(cue);
  const active = activeWord(spans, time);
  return spans.map((span) => ({ ...span, active: span === active }));
}
