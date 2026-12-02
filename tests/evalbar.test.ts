import { describe, expect, it } from 'vitest';
import { whiteEval, finalEval } from '../src/core/evalbar';

describe('evaluation bar', () => {
  it('turns the side-to-move score into White\'s view', () => {
    expect(whiteEval({ cp: 130 }, 'w')).toMatchObject({ label: '+1.3', leader: 'w' });
    expect(whiteEval({ cp: 130 }, 'b')).toMatchObject({ label: '-1.3', leader: 'b' });
    expect(whiteEval({ cp: 3 }, 'w')).toMatchObject({ label: '0.0', leader: null, forWhite: expect.closeTo(50, 0) });
    expect(whiteEval({ cp: 300 }, 'w').forWhite).toBeGreaterThan(70);
  });
  it('shows mates', () => {
    expect(whiteEval({ mate: 3 }, 'w')).toEqual({ forWhite: 100, label: 'M3', leader: 'w' });
    expect(whiteEval({ mate: 2 }, 'b')).toEqual({ forWhite: 0, label: '-M2', leader: 'b' });
    expect(whiteEval({ mate: -1 }, 'b')).toEqual({ forWhite: 100, label: 'M1', leader: 'w' });
    expect(finalEval('draw').forWhite).toBe(50);
  });
});
