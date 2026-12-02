import { Chess } from 'chess.js';
import { applyUci } from './chess';
import type { Color } from './types';
import type { FacedLine } from './train';

/** One position in the map of your lines: the move that reached it and where the lines go next. */
export interface TreeNode {
  id: string;
  /** the move that led here (empty for the start) */
  uci: string; san: string;
  /** 0 for the start position, 1 after the first move, ... */
  ply: number;
  fen: string;
  /** share of your games (among these lines) that pass through this position */
  share: number;
  /** share among the alternatives at the parent position */
  local: number;
  /** whose move led here */
  by?: Color;
  children: TreeNode[];
  /** the lines that pass through, most common first */
  lines: FacedLine[];
  parent?: TreeNode;
  /** layout: leaf order (for drawing) */
  row: number;
}

/** Merges the lines into one tree from the starting position. */
export function buildTree(lines: FacedLine[]): TreeNode {
  const total = lines.reduce((s, l) => s + l.share, 0) || 1;
  const root: TreeNode = { id: '', uci: '', san: '', ply: 0, fen: new Chess().fen(), share: 1, local: 1, children: [], lines: [], row: 0 };
  for (const line of [...lines].sort((a, b) => b.share - a.share)) {
    let node = root;
    node.lines.push(line);
    const g = new Chess();
    for (let i = 0; i < line.moves.length; i++) {
      const uci = line.moves[i];
      let next = node.children.find((c) => c.uci === uci);
      const by = g.turn() as Color;
      const m = applyUci(g, uci);
      if (!m) break;
      if (!next) {
        next = { id: `${node.id}${node.id ? ' ' : ''}${uci}`, uci, san: m.san, ply: i + 1, fen: g.fen(), share: 0, local: 0, by, children: [], lines: [], parent: node, row: 0 };
        node.children.push(next);
      }
      next.share += line.share / total;
      next.lines.push(line);
      node = next;
    }
  }
  // Order branches by how often they happen, then lay leaves out top to bottom.
  let row = 0;
  const visit = (n: TreeNode) => {
    n.children.sort((a, b) => b.share - a.share);
    const sum = n.children.reduce((s, c) => s + c.share, 0) || 1;
    for (const c of n.children) c.local = c.share / sum;
    if (!n.children.length) { n.row = row++; return; }
    n.children.forEach(visit);
    n.row = (n.children[0].row + n.children[n.children.length - 1].row) / 2;
  };
  visit(root);
  return root;
}

/** Finds a node by id (the moves joined by spaces). */
export function findNode(root: TreeNode, id: string): TreeNode | undefined {
  if (!id) return root;
  let node: TreeNode | undefined = root;
  for (const uci of id.split(' ')) node = node?.children.find((c) => c.uci === uci);
  return node;
}

/** Every node, depth first. */
export function allNodes(root: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (n: TreeNode) => { out.push(n); n.children.forEach(walk); };
  walk(root);
  return out;
}

/** The node's moves from the start, oldest first (the root excluded). */
export function pathTo(node: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  for (let n: TreeNode | undefined = node; n && n.parent; n = n.parent) out.unshift(n);
  return out;
}

/** Number shown before a move: "1." for White's first move, "1..." for Black's. */
export const moveNumber = (ply: number) => (ply % 2 === 1 ? `${(ply + 1) / 2}.` : `${ply / 2}...`);
