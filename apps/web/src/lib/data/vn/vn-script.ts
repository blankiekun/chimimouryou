/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A game's own script, taken from its files on this computer (apps/desktop/script-scan.js): where
 * in it the hooked lines are, which of it was read, and how long its shown text is. The script is
 * copyrighted text: it stays on the computer it was read from, never synced or sent. Not upstream.
 */

import { countedText } from '$lib/functions/get-character-count';
import { hashPage } from '$lib/data/vn/vn';

/** A run of Japanese text and what stands around it: the bytes before, after, and at its line's start */
export type ScriptSegment = [text: string, before: string, after: string, head: string];

export interface GameScript {
  /** Changes with the script's text: ranges are only good for the script they were made with */
  id: string;
  files: { name: string; segments: ScriptSegment[] }[];
}

/** From, to (not included), in the script's counted characters */
export type ScriptRange = [number, number];

export interface ScriptPlace {
  /** exact: the only place that fits the lines; several: `count` places fit */
  state: 'exact' | 'several' | 'none';
  count: number;
  /** The script file, when exact. Never shown: names and counts can tell what is to come */
  file?: string;
}

interface Candidate {
  at: number;
  /** What was read on the way here, kept only if this turns out to be the place */
  read: ScriptRange[];
}

/** Characters a line needs to say where it is; shorter ones (はい。) only follow a known place */
const anchorLength = 8;
const maxCandidates = 20;
/** Lines in a row found nowhere before the place is given up */
const maxMisses = 3;
/** Read segments needed before the way shown text is written is known */
const minLearned = 20;
/** Segments between two read ones that still count as read through, for `length` */
const readThrough = 60;
/**
 * Share of a way of writing's characters that must have been read for it to be shown text. Low:
 * lines the hook missed or earlier sessions left out look passed over, while comments and the like
 * are never read at all.
 */
const shownShare = 0.05;
/** Counted characters up to which a text is told by itself: speakers' names between the lines */
const nameLength = 6;
/** Counted characters (comments, names) that can lie between read text and the line after it */
const nextWithin = 300;

/** Sorted, with touching ranges joined. */
export function mergeRanges(ranges: ScriptRange[]) {
  const merged: ScriptRange[] = [];

  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);

    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }

  return merged;
}

const longest = (ranges: ScriptRange[]) => Math.max(0, ...ranges.map(([from, to]) => to - from));
const covered = (ranges: ScriptRange[]) => ranges.reduce((sum, [from, to]) => sum + to - from, 0);

export class VnScript {
  readonly id: string;
  /** Every segment's counted characters, one after another: positions are offsets in it */
  readonly text: string;
  private segments: { file: number; from: number; to: number; marks: string[] }[] = [];
  private files: { name: string; from: number; to: number }[] = [];
  private raw: string[] = [];

  constructor(script: GameScript) {
    const parts: string[] = [];
    const known = new Set<string>();
    let at = 0;

    this.id = script.id;
    for (const { name, segments } of script.files) {
      const texts = segments.map(([text]) => countedText(text));
      const whole = texts.join('\n');

      // The same file twice (a patch, a second disc) would leave every place in it in doubt.
      if (known.has(whole)) continue;
      known.add(whole);

      const from = at;

      segments.forEach(([text, before, after, head], index) => {
        const { length } = texts[index];
        const to = at + length;
        // Single characters are often code that reads as one: judged apart from the text.
        const kind = length === 1 ? 'c' : 't';

        // By itself when short, by all of its surroundings, then by less of them (see `length`).
        const marks = [
          ...(length <= nameLength ? [`n${text}`] : []),
          `0${kind}${before}|${after}|${head}`,
          `1${kind}${before}|${head}`,
          `2${kind}${before.slice(-1)}|${after}`
        ];

        this.segments.push({ file: this.files.length, from: at, to, marks });
        this.raw.push(text);
        at = to;
      });
      parts.push(...texts);
      this.files.push({ name, from, to: at });
    }
    this.text = parts.join('');
  }

  /** The pieces of a line just around `at`: names, ruby and codes in it are passed over. */
  near(key: string, at: number, ahead = 4000) {
    const start = Math.max(0, at - 200);
    const view = this.text.slice(start, at + ahead);
    const pieces: ScriptRange[] = [];
    let from = at - start;

    for (let index = 0; index < key.length;) {
      let low = 0;
      let high = key.length - index;

      while (low < high) {
        const middle = Math.ceil((low + high) / 2);

        if (view.includes(key.slice(index, index + middle))) low = middle;
        else high = middle - 1;
      }
      if (low < Math.min(3, key.length)) {
        index += 1;
        continue;
      }

      const piece = key.slice(index, index + low);
      const next = view.indexOf(piece, from);
      const found = next < 0 ? view.indexOf(piece) : next;

      pieces.push([start + found, start + found + low]);
      from = found + low;
      index += low;
    }

    return pieces;
  }

  /** Every place that holds the text, undefined when there are too many to tell anything. */
  private occurrences(text: string) {
    const found: number[] = [];

    for (let at = this.text.indexOf(text); at >= 0; at = this.text.indexOf(text, at + 1)) {
      found.push(at);
      if (found.length > maxCandidates) return undefined;
    }

    return found;
  }

  /** Every place that holds the whole line. */
  whole(key: string): ScriptRange[][] {
    return (this.occurrences(key) ?? []).map((at) => [[at, at + key.length]]);
  }

  /** Every place that holds most of a line. */
  partly(key: string): ScriptRange[][] {
    if (!this.occurrences(key)) return [];

    for (let index = 0; index + anchorLength <= key.length; index += 1) {
      const fits = (this.occurrences(key.slice(index, index + anchorLength)) ?? [])
        .map((at) => this.near(key, Math.max(0, at - index), key.length * 2 + 200))
        .filter((pieces) => fitsLine(pieces, key));

      if (fits.length) return fits;
    }

    return [];
  }

  fileAt(at: number) {
    return this.files.find(({ from, to }) => from <= at && at < to);
  }

  /** The last segment starting at or before `at` that has text there. */
  private segmentAt(at: number) {
    let low = 0;
    let high = this.segments.length - 1;

    while (low < high) {
      const middle = Math.ceil((low + high) / 2);

      if (this.segments[middle].from <= at) low = middle;
      else high = middle - 1;
    }

    return low;
  }

  /**
   * Characters of the script (or of `span` of it) the game shows, undefined until enough was read
   * to tell them from file names, comments and the like: text written the way read text is
   * (`marks`), not the way text is that was only ever passed over while reading.
   */
  length(read: ScriptRange[], [start, end]: ScriptRange = [0, this.text.length]) {
    const hits = new Set<number>();

    for (const [from, to] of read) {
      for (let index = this.segmentAt(from); index < this.segments.length; index += 1) {
        const segment = this.segments[index];

        if (segment.from >= to) break;
        if (segment.to > segment.from && segment.to > from) hits.add(index);
      }
    }
    if (hits.size < minLearned) return undefined;

    const votes = new Map<string, { times: number; shown: number; passed: number }>();
    const vote = (index: number, kind: 'shown' | 'passed') => {
      const { from, to, marks } = this.segments[index];

      for (const mark of marks) {
        const count = votes.get(mark) ?? { times: 0, shown: 0, passed: 0 };

        count.times += 1;
        count[kind] += to - from;
        votes.set(mark, count);
      }
    };
    const order = [...hits].sort((a, b) => a - b);

    order.forEach((index, position) => {
      vote(index, 'shown');

      const next = order[position + 1];

      if (!next || next - index >= readThrough) return;
      if (this.segments[index].file !== this.segments[next].file) return;
      for (let between = index + 1; between < next; between += 1) {
        if (this.segments[between].to > this.segments[between].from) vote(between, 'passed');
      }
    });

    return this.segments.reduce((sum, { from, to, marks }) => {
      if (to <= start || from >= end) return sum;

      const known = marks.map((mark) => votes.get(mark)).find((count) => count && count.times >= 3);

      return known && known.shown >= (known.shown + known.passed) * shownShare
        ? sum + Math.min(to, end) - Math.max(from, start)
        : sum;
    }, 0);
  }

  /**
   * Where lines counted before the script was known are (`VnRead.pages`, hashes), if in one place
   * only. A line is one segment or a few in a row, as ruby and codes split them.
   */
  recover(pages: string[]): ScriptRange[] {
    const wanted = new Set(pages);
    const found = new Map<string, ScriptRange | undefined>();

    this.segments.forEach(({ file, from }, index) => {
      let line = '';

      for (let end = index; this.segments[end]?.file === file && end < index + 12; end += 1) {
        line += this.raw[end].replace(/\s/gu, '');
        if (line.length > 200) break;
        // Short lines are in many places, and the hash alone wouldn't tell which was read.
        if (line.length <= 6) continue;

        const hash = hashPage(line);

        if (wanted.has(hash))
          found.set(hash, found.has(hash) ? undefined : [from, this.segments[end].to]);
      }
    });

    return mergeRanges([...found.values()].filter((range) => range !== undefined));
  }
}

/** Most of the line, with a piece long enough not to be there by chance. */
function fitsLine(pieces: ScriptRange[], key: string) {
  return (
    covered(pieces) >= key.length * 0.6 && longest(pieces) >= Math.min(anchorLength, key.length / 2)
  );
}

/** Follows hooked lines through a script. Nothing counts as read while two places still fit. */
export class ScriptFollower {
  private candidates: Candidate[] = [];
  private misses = 0;

  /** `at`: the last place of another session, sure only once a line follows it */
  constructor(
    readonly script: VnScript,
    public read: ScriptRange[] = [],
    at?: number
  ) {
    if (at === undefined) return;
    this.candidates = [{ at, read: [] }];
    this.misses = 1;
  }

  /** Kept for the next session. */
  get at() {
    return this.candidates.length === 1 ? this.candidates[0].at : undefined;
  }

  /** Characters of the script read, each once. */
  get characters() {
    return covered(this.read);
  }

  /** The script's length; places still in doubt hold the same text, so any of them tells it. */
  get length() {
    return this.lengthOf();
  }

  /** The shown characters of a part of the script (all of it without one). */
  lengthOf(part?: ScriptRange) {
    return this.script.length([...this.read, ...(this.candidates[0]?.read ?? [])], part);
  }

  /** Shown characters from a part's start to the place, undefined when that isn't known or in it. */
  readOf([from, to]: ScriptRange) {
    const { at } = this;

    if (at === undefined || this.misses || at < from || at > to) return undefined;

    return this.lengthOf([from, at]);
  }

  get place(): ScriptPlace {
    const count = this.candidates.length;

    // A line that isn't here: a menu, or the game went elsewhere. The next lines tell.
    if (count !== 1 || this.misses) return { state: count > 1 ? 'several' : 'none', count };

    const file = this.script.fileAt(Math.max(0, this.candidates[0].at - 1));

    return { state: 'exact', count, file: file?.name };
  }

  /** A line the game showed; true when it is in the script. */
  add(line: string) {
    const key = countedText(line);

    if (!key) return false;

    const short = key.length < anchorLength;
    let follow = this.candidates
      .map((candidate) => ({
        candidate,
        pieces: this.script.near(key, candidate.at, short ? 300 : 4000 + key.length * 2)
      }))
      .filter(({ pieces }) => (short ? covered(pieces) >= key.length : fitsLine(pieces, key)));

    // A line that only partly fits here but is whole somewhere else: the game jumped.
    const jumped =
      short || follow.some(({ pieces }) => longest(pieces) >= key.length)
        ? []
        : this.script.whole(key);

    if (jumped.length) follow = [];
    if (!short) {
      // A place with the line in one piece beats one with its words here and there.
      const best = Math.max(...follow.map(({ pieces }) => longest(pieces)));

      follow = follow.filter(({ pieces }) => longest(pieces) >= best * 0.9);
    }

    if (short) {
      // Says nothing about where it is: moves the places it fits, rules none out.
      follow.forEach(({ candidate, pieces }) => advance(candidate, pieces));
    } else if (follow.length) {
      this.candidates = follow.map(({ candidate, pieces }) => advance(candidate, pieces));
      this.misses = 0;
    } else {
      const places = jumped.length ? jumped : this.script.partly(key);

      if (places.length) {
        this.candidates = places.map((pieces) => advance({ at: 0, read: [] }, pieces));
        this.choose();
        this.misses = 0;
      } else if ((this.misses += 1) >= maxMisses) this.candidates = [];
    }
    this.settle();

    return short ? follow.length > 0 : this.misses === 0;
  }

  /** Whether text at a place was read, comes right after read text, or neither. */
  private readAt(at: number): 'read' | 'next' | 'unread' {
    if (this.read.some(([from, to]) => from <= at && at < to)) return 'read';

    const file = this.script.fileAt(at);

    return this.read.some(([, to]) => to <= at && at - to < nextWithin && to > (file?.from ?? 0))
      ? 'next'
      : 'unread';
  }

  /**
   * Of several places a line fits, the only one right after what was read, else the only one read
   * before. Any other tie waits for the next lines.
   */
  private choose() {
    if (this.candidates.length < 2) return;

    for (const wanted of ['next', 'read']) {
      const fits = this.candidates.filter(({ read }) => this.readAt(read[0][0]) === wanted);

      if (fits.length === 1) this.candidates = fits;
      if (fits.length) return;
    }
  }

  /** Places holding the words on screen, likeliest first; none for a text too short to tell. */
  search(query: string) {
    const key = countedText(query);

    if (key.length < anchorLength) return undefined;

    const order = ['next', 'read', 'unread'];

    return this.script
      .whole(key)
      .map(([[from, to]]) => ({ from, to, state: this.readAt(from) }))
      .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  }

  /** The reader says where they are. */
  goTo(at: number) {
    this.candidates = [{ at, read: [] }];
    this.misses = 0;
  }

  private settle() {
    // Two candidates that reached the same place are one.
    this.candidates = [...new Map(this.candidates.map((each) => [each.at, each])).values()];
    if (this.candidates.length !== 1) return;

    const [candidate] = this.candidates;

    if (candidate.read.length) this.read = mergeRanges([...this.read, ...candidate.read]);
    candidate.read = [];
  }
}

function advance(candidate: Candidate, pieces: ScriptRange[]) {
  candidate.read.push(...pieces);
  // Its last sure piece, else its longest: a stray one of 3 characters may be further on.
  candidate.at = (pieces.findLast(([from, to]) => to - from >= anchorLength) ??
    pieces.reduce((best, piece) => (piece[1] - piece[0] > best[1] - best[0] ? piece : best)))[1];

  return candidate;
}
