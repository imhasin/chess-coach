import { Chess } from 'chess.js';
import { applyUci, lineToSan, phaseOf } from './chess';
import { detect } from './detectors';
import { classifyMore } from './classify';
import type { Engine, EngineLine, HumanModel, MoveAssessment, VerdictKind } from './types';

/** Tunable cut-offs. Probabilities are 0-1, losses are win-chance points. */
export const POLICY = {
  soundLoss: 5,
  mistakeLoss: 10,
  seriousLoss: 20,
  habitAt: 0.4,
  nextStepAt: 0.25,
  practicalAt: 0.2,
  greatFindBelow: 0.2,
  targetStep: 200,
};

/** Centipawns to winning chances (0-100); logistic fit published by Lichess. */
export function winChance(line: Pick<EngineLine, 'cp' | 'mate'>): number {
  if (line.mate !== undefined) return line.mate > 0 ? 100 : 0;
  const cp = Math.max(-1500, Math.min(1500, line.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function classify(x: { loss: number; pLevel: number; pTarget: number; pPlayed: number; isBest: boolean }): VerdictKind {
  if (x.loss >= POLICY.mistakeLoss) {
    if (x.pLevel >= POLICY.habitAt) return 'habit';
    if (x.pTarget >= POLICY.nextStepAt) return 'next_step';
    return 'hard';
  }
  if (x.loss < 2 && x.pLevel < POLICY.greatFindBelow) return 'great_find';
  if (!x.isBest && x.loss < POLICY.soundLoss && x.pPlayed >= POLICY.practicalAt) return 'practical';
  return 'fine';
}

export const severityOf = (loss: number): MoveAssessment['severity'] =>
  loss >= POLICY.seriousLoss ? 'serious' : loss >= POLICY.mistakeLoss ? 'mistake' : loss >= POLICY.soundLoss ? 'slip' : 'none';

export interface AssessOptions { level: number; depth?: number; priorSan?: string[] }

export async function assessMove(
  engine: Engine, human: HumanModel, fenBefore: string, moveUci: string, opts: AssessOptions,
): Promise<MoveAssessment> {
  const depth = opts.depth ?? 14;
  const game = new Chess(fenBefore);
  const move = applyUci(game, moveUci);
  if (!move) throw new Error(`Illegal move ${moveUci} in ${fenBefore}`);
  const fenAfter = game.fen();

  const lines = await engine.analyse(fenBefore, { depth, multipv: 5 });
  if (!lines.length) throw new Error('Engine returned no analysis');
  const best = lines[0];
  let mine = lines.find((l) => l.move === moveUci);
  if (!mine) mine = (await engine.analyse(fenBefore, { depth, searchMoves: [moveUci] }))[0];

  const winBefore = winChance(best);
  const delivered = game.isCheckmate();
  const winAfter = delivered ? 100 : winChance(mine);
  const loss = delivered ? 0 : Math.max(0, winBefore - winAfter);

  // The opponent's best answer, searched from the new position.
  const reply = game.isGameOver() ? undefined : (await engine.analyse(fenAfter, { depth }))[0];

  const acceptableLines = lines.filter((l) => winBefore - winChance(l) < POLICY.soundLoss);
  const acceptable = acceptableLines.map((l) => l.move);
  if (loss < POLICY.soundLoss && !acceptable.includes(moveUci)) acceptable.push(moveUci);

  const [here, above] = await Promise.all([
    human.predict(fenBefore, opts.level),
    human.predict(fenBefore, opts.level + POLICY.targetStep),
  ]);
  const mass = (m: Map<string, number>) => Math.min(1, acceptable.reduce((s, u) => s + (m.get(u) ?? 0), 0));
  const pLevel = mass(here), pTarget = mass(above), pPlayed = here.get(moveUci) ?? 0;

  const verdict = classify({ loss, pLevel, pTarget, pPlayed, isBest: moveUci === best.move });
  const findings = delivered ? [] : detect({ fenBefore, moveUci, reply, best, priorSan: opts.priorSan })
    // Tactical claims are only made when the move actually cost something.
    .filter((f) => f.concept === 'opening_principle' || loss >= POLICY.soundLoss);
  if (!delivered && loss >= POLICY.soundLoss) {
    const tactical = findings.filter((f) => f.concept !== 'opening_principle');
    findings.push(...classifyMore({ fenBefore, moveUci, reply, best, tactical, loss }));
  }
  if (loss >= POLICY.mistakeLoss && !findings.some((f) => f.concept !== 'opening_principle')) {
    findings.unshift({ concept: 'positional', text: 'the engine rates this clearly worse, but no simple tactical cause was identified' });
  }

  // Suggest the sound move that people at the next level actually find.
  const practical = [...acceptableLines].sort((a, b) => (above.get(b.move) ?? 0) - (above.get(a.move) ?? 0));
  const betterSan = loss >= POLICY.soundLoss
    ? [...new Set([practical[0]?.move, best.move].filter(Boolean) as string[])].map((u) => lineToSan(fenBefore, [u])[0])
    : [];

  return {
    fenBefore, fenAfter, moveUci, moveSan: move.san, loss, winBefore, winAfter, verdict,
    severity: severityOf(loss), bestUci: best.move, bestSan: lineToSan(fenBefore, [best.move])[0],
    betterSan, refutationSan: loss >= POLICY.soundLoss && reply ? lineToSan(fenAfter, reply.pv, 5) : [],
    acceptable, pLevel, pTarget, pPlayed, findings, phase: phaseOf(fenBefore), level: opts.level,
  };
}
