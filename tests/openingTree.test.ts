import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildTree, findNode, allNodes, pathTo, moveNumber } from '../src/core/openingTree';
import type { FacedLine } from '../src/core/train';

const uci = (san: string) => { const g = new Chess(); return san.split(' ').map((s) => { const m = g.move(s); return m.from + m.to; }); };
const line = (san: string, share: number): FacedLine => ({ id: san, color: 'w', opening: 'x', moves: uci(san), san: san.split(' '), share, games: 0 });

describe('opening tree', () => {
  const lines = [line('e4 c5 Nf3 d6', 0.5), line('e4 c5 Nf3 Nc6', 0.2), line('e4 e5 Nf3 Nc6', 0.3)];
  const root = buildTree(lines);
  it('merges shared starts and branches where lines split', () => {
    expect(root.children).toHaveLength(1);
    const e4 = root.children[0];
    expect(e4.san).toBe('e4');
    expect(e4.share).toBeCloseTo(1);
    expect(e4.children.map((c) => c.san)).toEqual(['c5', 'e5']);
    expect(e4.children[0].local).toBeCloseTo(0.7);
    expect(e4.children[0].by).toBe('b');
  });
  it('lays leaves out in rows and keeps the most common line first', () => {
    const leaves = allNodes(root).filter((n) => !n.children.length);
    expect(leaves.map((n) => n.row)).toEqual([0, 1, 2]);
    expect(root.lines[0].id).toBe('e4 c5 Nf3 d6');
    const c5 = findNode(root, 'e2e4 c7c5')!;
    expect(c5.lines.map((l) => l.id)).toEqual(['e4 c5 Nf3 d6', 'e4 c5 Nf3 Nc6']);
  });
  it('finds paths and numbers moves', () => {
    const n = findNode(root, uci('e4 e5 Nf3').join(' '))!;
    expect(pathTo(n).map((x) => x.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(findNode(root, 'a2a3')).toBeUndefined();
    expect(moveNumber(1)).toBe('1.');
    expect(moveNumber(2)).toBe('1...');
    expect(moveNumber(3)).toBe('2.');
  });
});
