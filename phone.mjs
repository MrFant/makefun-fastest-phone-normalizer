// Phone number normalizer for the "Fastest Phone Normalizer" bounty.
//
// Reads the single <id>.in file in the input directory and writes <id>.out
// with one answer per input line: the number in E.164 form, or INVALID.
// The input is ASCII, so the file is handled as bytes in one pass: each line
// is read from the input buffer and its answer is written straight into the
// output buffer.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Calling codes of the table. Each entry packs the allowed national-number
// lengths as a bitmask (bit L is set when L digits are allowed) in the low
// 15 bits, and 0x8000 when the country has the trunk prefix 0. A zero entry
// means the number is not a calling code of the table.
const CODES = new Uint16Array(1000);

function defineCode(code, hasTrunkZero, ...lengths) {
  let mask = 0;
  for (const len of lengths) mask |= 1 << len;
  CODES[code] = mask | (hasTrunkZero ? 0x8000 : 0);
}

defineCode(1, false, 10);
defineCode(20, true, 8, 9, 10);
defineCode(27, true, 9);
defineCode(30, false, 10);
defineCode(31, true, 9);
defineCode(32, true, 8, 9);
defineCode(33, true, 9);
defineCode(34, false, 9);
defineCode(39, false, 6, 7, 8, 9, 10, 11);
defineCode(40, true, 9);
defineCode(41, true, 9);
defineCode(44, true, 9, 10);
defineCode(45, false, 8);
defineCode(46, true, 7, 8, 9);
defineCode(47, false, 8);
defineCode(48, false, 9);
defineCode(49, true, 6, 7, 8, 9, 10, 11);
defineCode(51, true, 8, 9);
defineCode(52, false, 10);
defineCode(55, true, 10, 11);
defineCode(56, false, 9);
defineCode(60, true, 8, 9, 10);
defineCode(61, true, 9);
defineCode(64, true, 8, 9, 10);
defineCode(65, false, 8);
defineCode(66, true, 8, 9);
defineCode(81, true, 9, 10);
defineCode(82, true, 8, 9, 10);
defineCode(84, true, 9, 10);
defineCode(86, true, 10, 11);
defineCode(90, true, 10);
defineCode(91, true, 10);
defineCode(92, true, 9, 10);
defineCode(94, true, 9);
defineCode(212, true, 9);
defineCode(234, true, 8, 10);
defineCode(254, true, 9);
defineCode(351, false, 9);
defineCode(353, true, 7, 8, 9);
defineCode(380, true, 9);
defineCode(420, false, 9);
defineCode(852, false, 8);
defineCode(886, true, 8, 9);
defineCode(966, true, 9);
defineCode(971, true, 8, 9);
defineCode(972, true, 8, 9);

const LF = 10;
const CR = 13;
const PLUS = 43;
const INVALID_LINE = Buffer.from("INVALID\n");

// Step 1: is buf[at..end) a well-formed extension tail? It must be one of
// the markers x, ext, ext., extension or # (any letter case), then blanks,
// then 1 to 6 digits, then blanks, then the end of the line.
function isExtension(buf, at, end) {
  let i = at;
  let c = buf[i] | 32;
  if (c === 35) {
    // '#'
    i++;
  } else if (c === 120) {
    // x
    i++;
  } else if (c === 101) {
    // ext, ext. or extension
    if (i + 3 > end) return false;
    if ((buf[i + 1] | 32) !== 120 || (buf[i + 2] | 32) !== 116) return false;
    i += 3;
    if (i < end) {
      const c3 = buf[i];
      if (c3 === 46) {
        i++; // the dot of "ext."
      } else if ((c3 | 32) === 101) {
        // the remaining "nsion" of "extension"
        if (i + 6 > end) return false;
        if (
          (buf[i + 1] | 32) !== 110 ||
          (buf[i + 2] | 32) !== 115 ||
          (buf[i + 3] | 32) !== 105 ||
          (buf[i + 4] | 32) !== 111 ||
          (buf[i + 5] | 32) !== 110
        ) {
          return false;
        }
        i += 6;
      }
    }
  } else {
    return false;
  }

  while (i < end && (buf[i] === 32 || buf[i] === 9)) i++;

  let digits = 0;
  while (i < end) {
    const b = buf[i];
    if (b >= 48 && b <= 57) {
      digits++;
      i++;
    } else break;
  }
  if (digits < 1 || digits > 6) return false;

  while (i < end && (buf[i] === 32 || buf[i] === 9)) i++;
  return i === end;
}

// Normalizes every line of the input buffer into a fresh output buffer.
export function normalizeBuffer(buf) {
  let start = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) start = 3;

  // Worst case is 8 bytes per input byte (one empty line per byte gives
  // "INVALID\n"), so this is always large enough.
  const out = Buffer.allocUnsafe(buf.length * 8 + 64);
  let o = 0;
  const digits = new Uint8Array(128);

  while (start < buf.length) {
    const lf = buf.indexOf(LF, start);
    const lineEnd = lf === -1 ? buf.length : lf;
    let end = lineEnd;
    if (end > start && buf[end - 1] === CR) end--; // CR LF line end
    const next = lf === -1 ? buf.length : lf + 1;

    // Steps 1 and 2 in one pass over the line: find where the extension
    // starts (if any), collect the digits and check every character.
    let n = 0; // number of digits collected
    let plus = 0;
    let seenDigit = 0;
    let cut = -1; // index of the first letter or '#', if any
    let bad = false;

    for (let i = start; i < end; i++) {
      const c = buf[i];
      if (c >= 48 && c <= 57) {
        digits[n++] = c - 48;
        seenDigit = 1;
      } else if (c === PLUS) {
        if (plus || seenDigit) {
          bad = true;
          break;
        }
        plus = 1;
      } else if (
        c !== 32 && // space
        c !== 9 && // tab
        c !== 45 && // hyphen
        c !== 46 && // dot
        c !== 47 && // slash
        c !== 40 && // (
        c !== 41 // )
      ) {
        if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 35) {
          cut = i; // the extension tail starts here
          break;
        }
        bad = true;
        break;
      }
    }

    let wrote = false;
    if (!bad && seenDigit && (cut === -1 || isExtension(buf, cut, end))) {
      let s = 0; // where the calling code starts in digits
      let ok = true;

      // Step 3: the international prefix.
      if (!plus) {
        const d0 = digits[0];
        if (d0 === 0) {
          const d1 = n > 1 ? digits[1] : -1;
          if (d1 === 0) {
            s = 2; // 00 is dropped
          } else if (d1 === 1 && n > 2 && digits[2] === 1) {
            s = 3; // 011 is dropped
          } else {
            ok = false; // a trunk 0 with no country named
          }
        } else if (n === 10 && d0 >= 2) {
          // A ten-digit North American national number.
          out[o] = PLUS;
          out[o + 1] = 49; // '1'
          for (let k = 0; k < 10; k++) out[o + 2 + k] = 48 + digits[k];
          out[o + 12] = LF;
          o += 13;
          wrote = true;
          ok = false;
        }
      }

      // Step 4: the calling code. No code of the table begins with another,
      // so the longest matching prefix is the only one that fits. A leading
      // zero cannot be a calling code.
      if (ok && digits[s] === 0) ok = false;
      if (ok) {
        let code = 0;
        let entry = 0;
        let codeLen = 0;
        const rem = n - s;
        if (rem >= 3) {
          code = digits[s] * 100 + digits[s + 1] * 10 + digits[s + 2];
          entry = CODES[code];
          if (entry) codeLen = 3;
        }
        if (!entry && rem >= 2) {
          code = digits[s] * 10 + digits[s + 1];
          entry = CODES[code];
          if (entry) codeLen = 2;
        }
        if (!entry && rem >= 1) {
          code = digits[s];
          entry = CODES[code];
          if (entry) codeLen = 1;
        }

        if (!entry) {
          ok = false;
        } else {
          const codeEnd = s + codeLen;

          // Step 5: the trunk prefix.
          let ns = codeEnd;
          let nl = n - ns;
          if ((entry & 0x8000) !== 0 && nl > 0 && digits[ns] === 0) {
            ns++;
            nl--;
          }

          // Step 6: the national number.
          if (nl === 0 || nl > 15 || ((entry & 0x7fff) & (1 << nl)) === 0) {
            ok = false;
          } else {
            const first = digits[ns];
            if (first === 0) {
              if (code !== 39) ok = false; // only Italy keeps a leading 0
            } else if (code === 1 && first < 2) {
              ok = false; // +1 national numbers start with 2 to 9
            }
          }

          // Step 7: the answer.
          if (ok) {
            out[o++] = PLUS;
            for (let k = s; k < codeEnd; k++) out[o++] = 48 + digits[k];
            for (let k = ns; k < n; k++) out[o++] = 48 + digits[k];
            out[o++] = LF;
            wrote = true;
          }
        }
      }
    }

    if (!wrote) {
      out.set(INVALID_LINE, o);
      o += 8;
    }
    start = next;
  }

  return out.subarray(0, o);
}

// Reads the only <id>.in file in inDir and writes <id>.out in outDir.
export function normalizeFile(inDir, outDir) {
  const names = readdirSync(inDir);
  let inputName = names.find((name) => name.endsWith(".in"));
  if (inputName === undefined) inputName = names.find((name) => !name.startsWith(".")) ?? names[0];

  const out = normalizeBuffer(readFileSync(join(inDir, inputName)));
  const outName = inputName.endsWith(".in")
    ? inputName.slice(0, -3) + ".out"
    : inputName + ".out";
  writeFileSync(join(outDir, outName), out);
}