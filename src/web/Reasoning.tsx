import type { DrillPly } from '../core/train';

/** The written explanation of a move: what it does, what it stops, the plan, a warning, then the numbers. */
export function Reasoning({ ply, title }: { ply: DrillPly; title?: string }) {
  const r = ply.reason;
  return (
    <div className={`why ${ply.outOfPrep ? 'prep' : ''}`} data-testid="why" aria-live="polite">
      <h3>{title ?? `${ply.yours ? 'You play' : 'They reply'} ${ply.san}`}</h3>
      {r ? (
        <>
          {r.name && <p className="why-name">This is the {r.name}.</p>}
          {r.idea.length > 0 && <><h4>The idea</h4><ul>{r.idea.map((t) => <li key={t}>{t}</li>)}</ul></>}
          {r.stops && <p className="why-stops">{r.stops}</p>}
          {r.warn && <p className="why-warn">{r.warn}</p>}
          {r.plan && <><h4>What comes next</h4><p>{r.plan}</p></>}
          <p className="muted why-info">{r.info.join(' ')}</p>
        </>
      ) : <ul>{ply.why.map((t) => <li key={t}>{t}</li>)}</ul>}
    </div>
  );
}
