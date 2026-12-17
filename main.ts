// Fast log secret redactor.
//
// Semantics are exactly the brief's three passes, in order:
//   1. /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g            -> [KEY]
//   2. /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
//   3. /\b(?:\d{4}[- ]?){3}\d{4}\b/g                -> [CARD]
//
// The email regex is by far the most expensive of the three when run as a
// replace: it tries its greedy local part at almost every word character and
// backtracks looking for '@'. So pass 2 is done by hand, anchored on '@'
// (found with the native indexOf scan), which visits only the characters
// around each '@'. For a given '@' the regex match is fully determined:
//   * the local part is the maximal run of local-part characters ending
//     just before '@', cut at the search position (end of the last match)
//     and at the end of any preceding [KEY] replacement;
//   * the domain is the maximal run of domain characters after '@', cut at
//     the start of any following key; the greedy domain gives back
//     characters until the LAST '.' that is followed by at least two
//     letters, and the match ends after the maximal run of letters there.
// The first '@' (left to right) that yields a match gives the leftmost
// regex match: a match using a later '@' cannot start before an earlier
// '@', because the local part cannot contain '@'. After a match, searching
// resumes at its end, exactly like a global replace.
//
// Keys are collected as intervals first (one regex exec pass). An email can
// never cross a [KEY] token ('[' and ']' are in neither email class), so
// bounding the local/domain runs by the neighbouring key intervals makes
// the hand scan on the original text identical to the regex on the
// key-replaced text. The output is assembled once, interleaving [KEY] and
// [EMAIL] tokens with untouched slices, and pass 3 is the card regex
// replace on that text (so a card glued to an email becomes visible once
// the email is [EMAIL], as the brief's order requires).
//
// The file is read and written as latin1 (one byte per character). Every
// character the patterns name is ASCII and replacements are ASCII, so
// working on the bytes gives byte-identical results on valid UTF-8 input
// while keeping the string one-byte and preserving every other byte.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir).find((f) => f.endsWith('.in'));
const t = readFileSync(inDir + '/' + name, 'latin1');
const n = t.length;

// Character classes, indexed by byte value.
const isLocal = new Uint8Array(256); // [A-Za-z0-9._%+-]
const isDomain = new Uint8Array(256); // [A-Za-z0-9.-]
const isLetter = new Uint8Array(256); // [A-Za-z]
for (let c = 65; c <= 90; c++) isLetter[c] = isLocal[c] = isDomain[c] = 1;
for (let c = 97; c <= 122; c++) isLetter[c] = isLocal[c] = isDomain[c] = 1;
for (let c = 48; c <= 57; c++) isLocal[c] = isDomain[c] = 1;
for (const c of [46, 95, 37, 43, 45]) isLocal[c] = 1; // . _ % + -
isDomain[46] = isDomain[45] = 1; // . -

// Pass 1: key intervals.
const keyStart = [];
const keyEnd = [];
const keyRe = /(?:sk|pk|mfk)_[-\w]{12,}/g;
let m;
while ((m = keyRe.exec(t))) {
  keyStart.push(m.index);
  keyEnd.push(m.index + m[0].length);
}

// Pass 2: emails, anchored on '@', emitting [KEY] tokens as they are passed.
let out = '';
let emit = 0; // original text before emit is already in out
let pos = 0; // regex search position (end of last email match)
let cursor = 0; // indexOf cursor for '@'
let ki = 0; // first key ending after the current '@'
let flush = 0; // first key not yet emitted
while (true) {
  const at = t.indexOf('@', cursor);
  if (at < 0) break;
  cursor = at + 1;
  while (ki < keyStart.length && keyEnd[ki] <= at) ki++;
  const barrier = ki > 0 ? keyEnd[ki - 1] : 0;
  const lower = pos > barrier ? pos : barrier;
  if (at <= lower) continue;
  let s = at - 1;
  if (!isLocal[t.charCodeAt(s)]) continue;
  while (s > lower && isLocal[t.charCodeAt(s - 1)]) s--;
  const limit = ki < keyStart.length ? keyStart[ki] : n;
  let r = at + 1;
  let dot = -1;
  while (r < limit) {
    const c = t.charCodeAt(r);
    if (!isDomain[c]) break;
    if (
      c === 46 &&
      r >= at + 2 &&
      r + 2 < limit &&
      isLetter[t.charCodeAt(r + 1)] &&
      isLetter[t.charCodeAt(r + 2)]
    )
      dot = r;
    r++;
  }
  if (dot < 0) continue;
  let e = dot + 3;
  while (e < limit && isLetter[t.charCodeAt(e)]) e++;
  while (flush < keyStart.length && keyStart[flush] < s) {
    out += t.slice(emit, keyStart[flush]) + '[KEY]';
    emit = keyEnd[flush];
    flush++;
  }
  out += t.slice(emit, s) + '[EMAIL]';
  emit = e;
  pos = e;
  cursor = e;
}
while (flush < keyStart.length) {
  out += t.slice(emit, keyStart[flush]) + '[KEY]';
  emit = keyEnd[flush];
  flush++;
}
out += t.slice(emit);

// Pass 3: cards.
out = out.replace(/\b(?:\d{4}[- ]?){3}\d{4}\b/g, '[CARD]');

writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', out, 'latin1');
