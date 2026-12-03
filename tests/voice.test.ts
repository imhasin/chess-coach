import { describe, expect, it } from 'vitest';
import { normalise, tokenize, toPhonemes, MAX_TOKENS } from '../src/web/tts/phonemes';
import { speechParts, sentences } from '../src/web/voice';

describe('natural voice text handling', () => {
  it('says squares, numbers and percentages as words', async () => {
    const p = await toPhonemes('Knight to f3, and 45% of players play it!');
    expect(p).toContain('ˈɛf θɹˈiː'); // "eff three"
    expect(p).toContain('pɚsˈɛnt'); // "percent"
    expect(p).toContain(','); // punctuation kept for pauses
    expect(p.endsWith('!')).toBe(true);
  });

  it('uses British pronunciation for British voices', async () => {
    expect(await toPhonemes('the centre', 'b')).not.toEqual(await toPhonemes('the centre', 'a'));
  });

  it('cleans up text before speaking it', () => {
    expect(normalise('Played in 62%  of games')).toBe('Played in 62 percent of games');
    expect(normalise('“Quoted”')).toBe('"Quoted"');
    expect(normalise('moves 10-12')).toBe('moves 10 to 12');
  });

  it('turns phonemes into the model token ids with start and end markers', () => {
    expect(tokenize('nˈaɪt')).toEqual([0, 56, 156, 43, 102, 62, 0]);
    expect(tokenize('a☃b')).toEqual([0, 43, 44, 0]); // unknown characters are dropped
    expect(tokenize('a'.repeat(900)).length).toBe(MAX_TOKENS + 2);
  });

  it('splits speech into sentences, and long sentences at commas', () => {
    expect(sentences('Good move. Now castle! Why? Because e4 is weak.')).toEqual(['Good move.', 'Now castle!', 'Why?', 'Because e4 is weak.']);
    const long = `${'This develops a piece, '.repeat(20)}and that is all.`;
    const parts = speechParts(long, 120);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
    expect(parts.join(' ')).toBe(long);
  });
});
