import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

// Top-10 word frequency: lowercase a-z words separated by whitespace.
// Grader mode reads /input/<id>.in (or $MAKEFUN_INPUT_DIR) and writes
// /output/<id>.out (or $MAKEFUN_OUTPUT_DIR); with no input file present it
// reads stdin and writes stdout, matching the public sample check.
//
// Words of up to 11 letters are packed exactly into a base-27 integer
// (digits 1..26, so 27^11 < 2^53 and the code also encodes the length).
// Words of up to 3 letters go to a direct counter array indexed by code;
// 4..11 letters go to an open-addressing hash table keyed by code, with
// the count and length packed into one Int32 (count << 4 | len). Longer
// words are keyed by a sampled hash in a second table and always verified
// byte-for-byte against the first occurrence before counting, so hash
// collisions can never merge distinct words.

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489, 10460353203,
  282429536481, 7625597484987, 205891132094649];

// Decode a word from its code padded to 11 base-27 digits. Padding with
// zero digits makes the padded code order-isomorphic to lexicographic
// word order (a word that prefixes another sorts first), which is how
// ties are compared without building strings.
function decodePadded(key) {
  let s = '';
  for (let p = 10; p >= 0; p--) {
    const d = Math.floor(key / POW27[p]) % 27;
    if (d === 0) break;
    s += String.fromCharCode(96 + d);
  }
  return s;
}

function solve(buf) {
  const n = buf.length;
  const direct = new Int32Array(19683); // codes for 1..3 letter words
  const directUsed = [];
  let cap = 4096;
  const est = n >> 3;
  while (cap < est && cap < 262144) cap <<= 1;
  let keys = new Float64Array(cap);
  let counts = new Int32Array(cap);
  let mask = cap - 1;
  let used = 0;
  const usedSlots = [];
  // Long-word (>11 letters) table, allocated on first use.
  const lStart = [], lLen = [], lCount = [], lHash = [];
  let lcap = 0, ltab = null, lmask = 0;

  let i = 0;
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let code = 0;
    // buf[n] is undefined, which fails both comparisons and ends the word.
    while ((b = buf[i]) >= 97 && b <= 122) {
      code = code * 27 + (b - 96);
      i++;
    }
    const len = i - start;
    if (len <= 3) {
      if (direct[code]++ === 0) directUsed.push(code);
      continue;
    }
    if (len <= 11) {
      let h = Math.imul(code, 2654435761);
      h ^= h >>> 13;
      let idx = h & mask;
      for (;;) {
        const k = keys[idx];
        if (k === code) { counts[idx] += 16; break; }
        if (k === 0) {
          keys[idx] = code;
          counts[idx] = 16 + len;
          usedSlots.push(idx);
          if (++used * 10 > cap * 7) {
            const ok = keys, oc = counts;
            cap <<= 1; mask = cap - 1;
            keys = new Float64Array(cap);
            counts = new Int32Array(cap);
            usedSlots.length = 0;
            for (let j = 0; j < ok.length; j++) {
              const kk = ok[j];
              if (kk !== 0) {
                let hh = Math.imul(kk, 2654435761);
                hh ^= hh >>> 13;
                let ii = hh & mask;
                while (keys[ii] !== 0) ii = (ii + 1) & mask;
                keys[ii] = kk;
                counts[ii] = oc[j];
                usedSlots.push(ii);
              }
            }
          }
          break;
        }
        idx = (idx + 1) & mask;
      }
      continue;
    }
    // Long word: sampled hash (first/last 11 letters, middle letter,
    // length), then exact byte comparison on every hash match.
    if (ltab === null) {
      lcap = 1024;
      ltab = new Int32Array(lcap).fill(-1);
      lmask = lcap - 1;
    }
    let h = Math.imul(len, 2654435761);
    for (let j = 0; j < 11; j++) h = Math.imul(h ^ buf[start + j], 16777619);
    for (let j = len - 11; j < len; j++) h = Math.imul(h ^ buf[start + j], 16777619);
    h = Math.imul(h ^ buf[start + (len >> 2)], 16777619);
    h = Math.imul(h ^ buf[start + (len >> 1)], 16777619);
    h = Math.imul(h ^ buf[start + ((len * 3) >> 2)], 16777619);
    let idx = (h ^ (h >>> 13)) & lmask;
    for (;;) {
      const ei = ltab[idx];
      if (ei === -1) {
        ltab[idx] = lStart.length;
        lStart.push(start); lLen.push(len); lCount.push(1); lHash.push(h);
        if (lStart.length * 10 > lcap * 7) {
          lcap <<= 1; lmask = lcap - 1;
          ltab = new Int32Array(lcap).fill(-1);
          for (let e = 0; e < lStart.length; e++) {
            let ii = (lHash[e] ^ (lHash[e] >>> 13)) & lmask;
            while (ltab[ii] !== -1) ii = (ii + 1) & lmask;
            ltab[ii] = e;
          }
        }
        break;
      }
      if (lHash[ei] === h && lLen[ei] === len &&
          buf.compare(buf, lStart[ei], lStart[ei] + len, start, start + len) === 0) {
        lCount[ei]++;
        break;
      }
      idx = (idx + 1) & lmask;
    }
  }

  // Threshold = 10th highest count (0 when fewer than 10 distinct words).
  const topC = new Int32Array(10);
  let topN = 0;
  const consider = (c) => {
    if (topN < 10 || c > topC[topN - 1]) {
      let j = topN < 10 ? topN++ : 9;
      while (j > 0 && topC[j - 1] < c) { topC[j] = topC[j - 1]; j--; }
      topC[j] = c;
    }
  };
  for (const j of directUsed) consider(direct[j]);
  for (const j of usedSlots) consider(counts[j] >> 4);
  for (const c of lCount) consider(c);
  const T = topN === 10 ? topC[9] : 0;

  let aboveN = 0;
  for (const j of directUsed) if (direct[j] > T) aboveN++;
  for (const j of usedSlots) if ((counts[j] >> 4) > T) aboveN++;
  for (const c of lCount) if (c > T) aboveN++;
  const needEq = Math.max(0, 10 - aboveN);

  // Entries above the threshold all appear; entries at the threshold
  // compete for the remaining places by word order (smallest first).
  const above = [], eq = [];
  const wordOf = (e) => e[2] >= 0
    ? buf.toString('latin1', lStart[e[2]], lStart[e[2]] + lLen[e[2]])
    : decodePadded(e[0]);
  const less = (sk, li, o) => (li < 0 && o[2] < 0)
    ? sk < o[0]
    : wordOf([sk, 0, li]) < wordOf(o);
  const pushEq = (sk, li) => {
    if (needEq <= 0) return;
    if (eq.length === needEq) {
      if (!less(sk, li, eq[eq.length - 1])) return;
      eq.pop();
    }
    let j = eq.length;
    eq.push([sk, T, li]);
    while (j > 0 && less(sk, li, eq[j - 1])) { eq[j] = eq[j - 1]; j--; }
    eq[j] = [sk, T, li];
  };
  for (const j of directUsed) {
    const c = direct[j];
    if (c < T) continue;
    const len = j < 27 ? 1 : (j < 729 ? 2 : 3);
    const key = j * POW27[11 - len];
    if (c > T) above.push([decodePadded(key), c]); else pushEq(key, -1);
  }
  for (const j of usedSlots) {
    const pc = counts[j];
    const c = pc >> 4;
    if (c < T) continue;
    const key = keys[j] * POW27[11 - (pc & 15)];
    if (c > T) above.push([decodePadded(key), c]); else pushEq(key, -1);
  }
  for (let e = 0; e < lCount.length; e++) {
    const c = lCount[e];
    if (c < T) continue;
    if (c > T) above.push([buf.toString('latin1', lStart[e], lStart[e] + lLen[e]), c]);
    else pushEq(Infinity, e);
  }
  const res = above.concat(eq.map((e) => [wordOf(e), T]));
  res.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  let out = '';
  for (let k = 0; k < res.length && k < 10; k++) out += res[k][0] + ' ' + res[k][1] + '\n';
  return out;
}

const inDir = process.env.MAKEFUN_INPUT_DIR;
let buf = null, outPath = null;
if (inDir) {
  const name = readdirSync(inDir).find((f) => f.endsWith('.in'));
  buf = readFileSync(inDir + '/' + name);
  outPath = (process.env.MAKEFUN_OUTPUT_DIR || '/output') + '/' +
    name.slice(0, -3) + '.out';
} else {
  let name = null;
  try { name = readdirSync('/input').find((f) => f.endsWith('.in')); } catch {}
  if (name) {
    buf = readFileSync('/input/' + name);
    outPath = '/output/' + name.slice(0, -3) + '.out';
  } else {
    buf = readFileSync(0);
  }
}
const out = solve(buf);
if (outPath) writeFileSync(outPath, out);
else process.stdout.write(out);
