import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildTree, findNode, allNodes, pathTo, moveNumber, type TreeNode } from '../core/openingTree';
import type { FacedLine } from '../core/train';
import type { Color } from '../core/types';
import { Board } from './Board';
import { useShowEval } from './store';
import { canSpeak, speak } from './voice';

const COL = 58, ROW = 30, PAD_X = 28, PAD_Y = 22;
const pct = (p: number) => `${Math.max(1, Math.round(p * 100))}%`;

/**
 * Your opening as a map: a board with arrows for every way the lines continue,
 * and a tree that branches from the first move. Click a branch or play a move
 * on the board to walk the lines; drill any line from where you are.
 */
export function OpeningMap({ lines, color, level, voice, drillButtons }: {
  lines: FacedLine[]; color: Color; level: number; voice: boolean;
  /** the drill buttons for one line (rendered by the page, which owns building and progress) */
  drillButtons: (line: FacedLine) => ReactNode;
}) {
  const showEval = useShowEval();
  const root = useMemo(() => buildTree(lines), [lines]);
  const nodes = useMemo(() => allNodes(root), [root]);
  const [id, setId] = useState('');
  const [note, setNote] = useState('');
  const node = findNode(root, id) ?? root;
  const path = pathTo(node);
  const onPath = new Set(['', ...path.map((n) => n.id)]);
  const mine = node.ply % 2 === (color === 'w' ? 0 : 1);
  const line = node.lines[0];
  const treeRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  // Bring the board into view when the map opens.
  useEffect(() => { topRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, []);

  const [auto, setAuto] = useState(true);
  const forward = useRef(false);
  const go = (n: TreeNode) => { forward.current = n.parent?.id === node.id; setId(n.id); setNote(''); };
  // Their replies play themselves: after you move forward to their turn, the most common reply follows.
  useEffect(() => {
    if (!auto || !forward.current || mine || !node.children.length) return;
    const t = setTimeout(() => { forward.current = true; setId(node.children[0].id); }, 650);
    return () => clearTimeout(t);
  }, [id, auto]);
  // Keyboard: left/right to step, up/down to switch between sibling branches.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft' && node.parent) { go(node.parent); e.preventDefault(); }
      if (e.key === 'ArrowRight' && node.children[0]) { go(node.children[0]); e.preventDefault(); }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && node.parent) {
        const sib = node.parent.children, i = sib.indexOf(node);
        const next = sib[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) { go(next); e.preventDefault(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [node]);
  // Keep the current move in view in the tree.
  useEffect(() => {
    const el = treeRef.current?.querySelector('[data-current="true"]');
    (el as SVGElement | null)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [id]);
  useEffect(() => { if (voice && canSpeak() && node.ply) speak(describe(node, color, level).join(' ')); }, [id]);

  // Arrows: your move in green; the opponent's replies blue (most common) and yellow (others).
  const arrows = node.children.slice(0, 4).map((c, i) => ({ uci: c.uci, brush: (mine ? 'green' : i === 0 ? 'blue' : 'yellow') as 'green' | 'blue' | 'yellow' }));

  function played(uci: string) {
    const next = node.children.find((c) => c.uci === uci);
    if (next) go(next);
    else setNote(node.children.length ? 'That move is not in these lines. Follow an arrow, or pick a branch in the map.' : 'This is the end of the line. Drill it, or go back and pick another branch.');
  }

  const width = PAD_X * 2 + COL * Math.max(1, ...nodes.map((n) => n.ply));
  const height = PAD_Y * 2 + ROW * Math.max(0, ...nodes.map((n) => n.row));
  const xy = (n: TreeNode) => ({ x: PAD_X + n.ply * COL, y: PAD_Y + n.row * ROW });

  return (
    <div className="opening-map" ref={topRef}>
      <div className="map-board">
        <Board evalBar={showEval} fen={node.fen} orientation={color} interactive lastMove={node.uci || undefined} arrows={arrows} onMove={played} />
        <div className="row map-nav">
          <button onClick={() => go(root)} disabled={!node.parent} aria-label="Back to the start">Start</button>
          <button onClick={() => node.parent && go(node.parent)} disabled={!node.parent} aria-label="Previous move">Back</button>
          <button onClick={() => node.children[0] && go(node.children[0])} disabled={!node.children.length} aria-label="Next move (most common)">Next</button>
          <label className="muted"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Play their replies automatically</label>
        </div>
      </div>
      <div className="map-side">
        <div className="map-tree" ref={treeRef} role="tree" aria-label="Your lines from the first move">
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
            {nodes.filter((n) => n.parent).map((n) => {
              const a = xy(n.parent!), b = xy(n), mx = (a.x + b.x) / 2;
              const hot = onPath.has(n.id);
              return <path key={`e${n.id}`} d={`M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`} className={hot ? 'edge hot' : 'edge'} style={{ strokeWidth: 1.5 + 7 * n.share }} />;
            })}
            {nodes.map((n) => {
              const { x, y } = xy(n);
              const cur = n.id === node.id, hot = onPath.has(n.id);
              const yours = n.by === color;
              return (
                <g key={`n${n.id}`} className={`node${cur ? ' current' : ''}${hot ? ' hot' : ''}${yours ? ' yours' : ''}`} transform={`translate(${x},${y})`}
                  role="treeitem" aria-selected={cur} aria-label={n.ply ? `${moveNumber(n.ply)} ${n.san}, ${pct(n.share)}` : 'Start position'}
                  data-current={cur} tabIndex={0} onClick={() => go(n)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { go(n); e.preventDefault(); } }}>
                  <circle r={n.ply ? 5 + 5 * Math.sqrt(n.share) : 7} />
                  <text y={-11} textAnchor="middle">{n.ply ? (n.ply % 2 ? `${(n.ply + 1) / 2}.${n.san}` : n.san) : 'Start'}</text>
                </g>
              );
            })}
          </svg>
        </div>
        <div className="map-info" aria-live="polite">
          {describe(node, color, level).map((t) => <p key={t}>{t}</p>)}
          {node.parent && node.parent.children.length > 1 && node.by !== color && (
            <div className="chips">
              <span className="muted">Other replies here:</span>
              {node.parent.children.map((c) => <button key={c.id} className={c.id === node.id ? 'chip on' : 'chip'} onClick={() => { forward.current = false; setId(c.id); }}>{c.san} <span className="muted">{pct(c.local)}</span></button>)}
            </div>
          )}
          {note && <p className="muted">{note}</p>}
          {line && (
            <div className="map-drill">
              <p className="muted">{node.children.length ? 'Most common line through here' : 'This line'} ({pct(line.share / (root.lines.reduce((s, l) => s + l.share, 0) || 1))} of the lines you face):</p>
              <div className="drill-buttons">{drillButtons(line)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Plain sentences about the current position, from the tree's numbers only. */
function describe(node: TreeNode, color: Color, level: number): string[] {
  const out: string[] = [];
  const mine = node.ply % 2 === (color === 'w' ? 0 : 1);
  if (!node.ply) out.push(color === 'w' ? 'The start. You have White: your first move is the green arrow.' : `The start. You have Black: blue and yellow arrows are White's most common first moves at your level.`);
  else {
    const by = node.by === color ? 'You play' : 'They play';
    out.push(`${by} ${node.san}${node.by !== color ? ` (${pct(node.local)} of the time in these lines, which follow players near ${level})` : ''}.`);
  }
  if (!node.children.length) out.push(node.by === color ? 'End of this line.' : 'End of this line. The drill continues from here with your answer.');
  else if (mine) out.push(`Your move: ${node.children[0].san} (green arrow).`);
  else if (node.children.length === 1) out.push(`They usually reply ${node.children[0].san}.`);
  else out.push(`They reply ${node.children.slice(0, 3).map((c) => `${c.san} ${pct(c.local)}`).join(', ')} of the time in these lines.`);
  return out;
}
