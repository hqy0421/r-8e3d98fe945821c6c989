import { positionLabel } from '../media/time.mjs';
import { wordPosition } from '../transcript/alignment.mjs';
import { byId, button, change, click, getValue, input, node, selectOptions, setText, setValue, submit, tableRow } from './elements.mjs';

export class TextPanel {
  constructor(desk, session, log) {
    this.desk = desk;
    this.session = session;
    this.log = log;
    this.wordKey = '';
    this.displayKey = '';
    this.editorCue = null;
    change('track', (id) => this.desk.load(id));
    input('find-caption', (value) => this.desk.setFilter(value));
    submit('correction-form', () => this.saveCorrection());
    click('correction-reset', () => this.dropCorrection());
    click('inspect-vtt', () => this.inspectFile());
    submit('offset-form', () => this.desk.calibration.setOffset(Number(getValue('offset'))));
    click('timing-reset', () => this.desk.calibration.reset());
  }

  saveCorrection() {
    const cue = this.desk.lookupSelected();
    if (this.desk.edits.save(this.desk.selected, this.desk.loaded, getValue('correction-text'), cue)) {
      const spans = this.desk.spans(this.desk.cue(this.desk.selected) ?? cue);
      const unplaced = spans.filter((span) => span.start === null).length;
      setText('correction-info', unplaced ? `已保存到本机草稿 · ${unplaced} 个词待取点` : '已保存到本机草稿');
    } else setText('correction-info', '需要有效的句段和正文');
  }

  dropCorrection() {
    this.desk.edits.drop(this.desk.selected, this.desk.loaded);
    setText('correction-info', '已恢复轨道原稿');
  }

  async inspectFile() {
    try {
      await this.desk.inspectFile();
    } catch (error) {
      setText('track-format', error.message);
    }
  }

  connect(recording) {
    this.editorCue = null;
    this.displayKey = '';
    this.wordKey = '';
    setValue('find-caption', '');
    selectOptions('track', recording.tracks, recording.tracks[0].id);
  }

  registerWord(cue, span) {
    const time = this.session.element.currentTime;
    if (time < cue.start || time >= cue.end) {
      setText('correction-info', `当前位置 ${positionLabel(time, 3)} 不在该句内，先移到词的开头再登记`);
      return;
    }
    const spans = this.desk.spans(cue);
    const before = spans.filter((item) => item.index < span.index && item.start !== null).at(-1);
    const after = spans.find((item) => item.index > span.index && item.start !== null);
    const outOfOrder = (before && time <= before.start) || (after && time >= after.start);
    if (outOfOrder) {
      setText('correction-info', `「${span.text}」须在相邻词之间取点，当前位置不合词序`);
      return;
    }
    const row = this.desk.words.record(cue, this.desk.loaded, span, time);
    if (!row) return;
    this.log.word(cue, { ...span, start: time, manual: true }, this.desk.loaded);
    setText('correction-info', `已登记「${span.text}」于 ${positionLabel(time, 3)}`);
  }

  renderCaption() {
    const time = this.session.element.currentTime;
    const cue = this.desk.at(time);
    if (!cue) {
      this.displayKey = '';
      this.wordKey = '';
      setText('active-speaker', '');
      setText('active-caption', this.desk.state === 'ready' ? '此处无字幕' : '等候字幕');
      return;
    }
    const words = wordPosition(cue, time);
    const active = words.find((word) => word.active)?.index ?? -1;
    const state = words.map((word) => word.start === null ? 'u' : (word.manual ? 'm' : 't')).join('');
    const identity = [cue.id, cue.text, cue.start, this.desk.loaded, state].join('|');
    if (identity === this.displayKey && active === this.wordKey) return;
    this.displayKey = identity;
    this.wordKey = active;
    setText('active-speaker', cue.speaker);
    const children = words.map(({ text, index, active, start, manual }) => button(text,
      () => this.registerWord(cue, words[index]),
      {
        className: [
          'word',
          active ? 'active' : '',
          start === null ? 'unplaced' : 'placed',
          manual ? 'manual' : ''
        ].filter(Boolean).join(' '),
        title: start === null ? '尚无可靠落点 · 移到词首后登记'
          : `${manual ? '已登记' : '轨内落点'} ${positionLabel(start, 3)} · 点击重新登记`,
        data: { index }
      }
    ));
    byId('active-caption').replaceChildren(...children);
  }

  renderDesk() {
    const { state, error, requested, loaded, checkVTT, selected, calibration } = this.desk;
    setText('track-state', state === 'ready' ? `已交付 ${this.desk.trackMeta()?.title}`
      : state === 'error' ? error : '字幕交付中');
    byId('track-state').dataset.loaded = loaded;
    byId('track-state').dataset.requested = requested;
    byId('inspect-vtt').disabled = state !== 'ready';
    setText('track-format', checkVTT ? `${checkVTT.cues.length} 句 · ${checkVTT.diagnostics.length} 条格式问题` : '');
    const rows = this.desk.filterRows();
    byId('transcript').replaceChildren(...rows.map((cue) => this.cueRow(cue, selected)));
    if (!rows.length) byId('transcript').append(node('p', { text: state === 'ready' ? '没有匹配字幕' : '等待句段' }));
    const selectedCue = this.desk.lookupSelected();
    const key = selectedCue ? `${loaded}/${selectedCue.id}/${selectedCue.text}` : '';
    if (key !== this.editorCue) {
      this.editorCue = key;
      setValue('correction-text', selectedCue?.text ?? '');
    }
    byId('correction-save').disabled = !selectedCue;
    byId('correction-reset').disabled = !selectedCue;
    setValue('offset', calibration.offset.toFixed(3));
    this.renderAlignment();
  }

  cueRow(cue, selected) {
    const spans = this.desk.spans(cue);
    const unplaced = spans.filter((span) => span.start === null).length;
    const pick = button(`${cue.speaker} · ${cue.text}`, () => this.desk.select(cue.id), {
      className: 'cue-text',
      'aria-pressed': String(cue.id === selected),
      data: { 'cueId': cue.id }
    });
    const jump = button(positionLabel(cue.start), () => {
      this.desk.select(cue.id);
      this.session.seek(cue.start, 'cue');
    }, { title: '跳到字幕入点', className: 'cue-time', data: { jump: cue.id } });
    const status = node('span', {
      text: unplaced ? `${unplaced} 词待取点` : '词位齐备',
      className: unplaced ? 'cue-words pending' : 'cue-words',
      title: unplaced ? '有词还没有可靠录音落点' : '每个词都有轨内或已登记落点'
    });
    return node('div', { className: 'cue-row', data: { unplaced } }, jump, pick, status);
  }

  renderAlignment() {
    const report = this.desk.alignment();
    const rows = report.rows.map((row) => tableRow([
      row.label,
      positionLabel(row.transcriptTime, 3),
      positionLabel(row.audioTime, 3),
      `${Math.round(row.error * 1000)} ms`,
      node('div', { className: 'reference-actions' },
        button('跳至参考点', () => this.session.seek(row.audioTime, 'reference'), { data: { reference: row.cueId } }),
        button('取当前位置', () => this.desk.calibration.setSample(row.cueId, this.session.element.currentTime),
          { data: { sample: row.cueId } })
      )
    ], { cue: row.cueId }));
    byId('alignment-rows').replaceChildren(...rows);
    setText('alignment-grade', `${report.grade} · 最大偏差 ${Math.round(report.peak * 1000)} ms`);
  }
}
