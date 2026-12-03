/**
 * Text → phonemes → token ids for the Kokoro voice model.
 *
 * Adapted from kokoro-js 1.2.1 (Apache-2.0, https://github.com/hexgrad/kokoro):
 * the same text clean-up, punctuation handling and phoneme fixes, without the
 * Hugging Face runtime it normally pulls in. The vocabulary is the model's own
 * tokenizer.json at the pinned revision.
 */
import { phonemize } from 'phonemizer';

/** "1995" → "19 95", "10:30" → "10 30"; decimals are left for later. */
function splitNum(s: string): string {
  if (s.includes('.')) return s;
  if (s.includes(':')) {
    const [h, m] = s.split(':').map(Number);
    return m === 0 ? `${h} o'clock` : m < 10 ? `${h} oh ${m}` : `${h} ${m}`;
  }
  const year = parseInt(s.slice(0, 4), 10);
  if (year < 1100 || year % 1000 < 10) return s;
  const left = s.slice(0, 2), right = parseInt(s.slice(2, 4), 10), suffix = s.endsWith('s') ? 's' : '';
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${suffix}`;
    if (right < 10) return `${left} oh ${right}${suffix}`;
  }
  return `${left} ${right}${suffix}`;
}
const pointNum = (s: string) => { const [a, b] = s.split('.'); return `${a} point ${b.split('').join(' ')}`; };

/** Makes text easier to pronounce: quotes, numbers, ranges, signs and abbreviations. */
export function normalise(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[^\S \n]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/([+-]?\d+(?:\.\d+)?)\s*(?:×|x)\b/g, '$1 times')
    .replace(/\bvs\.?(?= )/gi, 'versus')
    .replace(/\betc\.(?! [A-Z])/gi, 'etc')
    .replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNum)
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/\d*\.\d+/g, pointNum)
    .replace(/(?<=\d)-(?=\d)/g, ' to ')
    .replace(/(?<=\d)S/g, ' S')
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replace(/(?<=X')S\b/g, 's')
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (s) => s.replace(/\./g, '-'))
    .replace(/(?<=[A-Z])\.(?=[A-Z])/gi, '-')
    .trim();
}

const PUNCT = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCT_RUN = new RegExp(`(\\s*[${PUNCT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]+\\s*)+`, 'g');

/** Phonemes in the style the model was trained on (American English when `lang` is "a", British when "b"). */
export async function toPhonemes(text: string, lang: 'a' | 'b' = 'a'): Promise<string> {
  const clean = normalise(text);
  // Punctuation is kept as it is (it shapes pauses and intonation); only the words are phonemised.
  const parts: { punct: boolean; text: string }[] = [];
  let at = 0;
  for (const m of clean.matchAll(PUNCT_RUN)) {
    if (at < m.index!) parts.push({ punct: false, text: clean.slice(at, m.index) });
    if (m[0].length) parts.push({ punct: true, text: m[0] });
    at = m.index! + m[0].length;
  }
  if (at < clean.length) parts.push({ punct: false, text: clean.slice(at) });
  const voice = lang === 'a' ? 'en-us' : 'en';
  const joined = (await Promise.all(parts.map(async (p) => (p.punct ? p.text : (await phonemize(p.text, voice)).join(' '))))).join('');
  let out = joined
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');
  if (lang === 'a') out = out.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
  return out.trim();
}

/** The model's vocabulary (tokenizer.json, revision 1939ad2a). Characters outside it are dropped. */
const VOCAB: Record<string, number> = {
  ';': 1, ':': 2, ',': 3, '.': 4, '!': 5, '?': 6, '—': 9, '…': 10, '"': 11, '(': 12, ')': 13, '“': 14, '”': 15, ' ': 16,
  '̃': 17, 'ʣ': 18, 'ʥ': 19, 'ʦ': 20, 'ʨ': 21, 'ᵝ': 22, 'ꭧ': 23, A: 24, I: 25, O: 31, Q: 33, S: 35, T: 36, W: 39, Y: 41, 'ᵊ': 42,
  a: 43, b: 44, c: 45, d: 46, e: 47, f: 48, h: 50, i: 51, j: 52, k: 53, l: 54, m: 55, n: 56, o: 57, p: 58, q: 59, r: 60, s: 61, t: 62,
  u: 63, v: 64, w: 65, x: 66, y: 67, z: 68, 'ɑ': 69, 'ɐ': 70, 'ɒ': 71, 'æ': 72, 'β': 75, 'ɔ': 76, 'ɕ': 77, 'ç': 78, 'ɖ': 80, 'ð': 81,
  'ʤ': 82, 'ə': 83, 'ɚ': 85, 'ɛ': 86, 'ɜ': 87, 'ɟ': 90, 'ɡ': 92, 'ɥ': 99, 'ɨ': 101, 'ɪ': 102, 'ʝ': 103, 'ɯ': 110, 'ɰ': 111, 'ŋ': 112,
  'ɳ': 113, 'ɲ': 114, 'ɴ': 115, 'ø': 116, 'ɸ': 118, 'θ': 119, 'œ': 120, 'ɹ': 123, 'ɾ': 125, 'ɻ': 126, 'ʁ': 128, 'ɽ': 129, 'ʂ': 130,
  'ʃ': 131, 'ʈ': 132, 'ʧ': 133, 'ʊ': 135, 'ʋ': 136, 'ʌ': 138, 'ɣ': 139, 'ɤ': 140, 'χ': 142, 'ʎ': 143, 'ʒ': 147, 'ʔ': 148, 'ˈ': 156,
  'ˌ': 157, 'ː': 158, 'ʰ': 162, 'ʲ': 164, '↓': 169, '→': 171, '↗': 172, '↘': 173, 'ᵻ': 177,
};
/** The model accepts at most 512 tokens, two of which are the start and end markers. */
export const MAX_TOKENS = 510;

/** Token ids with the start and end markers (0), as the model expects. */
export function tokenize(phonemes: string): number[] {
  const ids: number[] = [];
  for (const ch of phonemes) { const id = VOCAB[ch]; if (id !== undefined) ids.push(id); }
  return [0, ...ids.slice(0, MAX_TOKENS), 0];
}
