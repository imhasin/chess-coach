import { useState } from 'react';
import { dueDrills, mistakeDrill, openingDrill, review, type Drill } from '../../core/drills';
import { allMistakes } from '../../core/playerModel';
import { CONCEPT_LABELS } from '../../core/types';
import { useStore, type Data } from '../store';
import { Puzzle } from '../Puzzle';

export const allDrills = (d: Data): Drill[] => [...allMistakes(d.reports).map(mistakeDrill), ...d.repertoire.map(openingDrill)];

export function Drills() {
  const { data, update } = useStore();
  const [current, setCurrent] = useState<Drill | null>(() => dueDrills(allDrills(data), data.schedule)[0] ?? null);
  const [solved, setSolved] = useState(0);
  if (!current) return <div className="card"><h2>Drills</h2><p>{solved ? `Done for now: ${solved} reviewed.` : 'Nothing is due. Analyse games, play the coach or build a repertoire to create drills.'}</p></div>;
  return (
    <>
      <p className="muted">Reviewed this session: {solved}</p>
      <Puzzle key={`${current.id}:${solved}`} fen={current.fen} answers={current.answers} title={current.title} strict={current.kind === 'opening'}
        context={current.context}
        onDone={(o) => {
          const schedule = review(data.schedule, current.id, o);
          update(() => ({ schedule }));
          setSolved((s) => s + 1);
          setCurrent(dueDrills(allDrills(data), schedule).find((d) => d.id !== current.id) ?? null);
        }} />
      {current.concepts.length > 0 && <details><summary>Show theme</summary>{current.concepts.map((c) => CONCEPT_LABELS[c]).join(', ')}</details>}
    </>
  );
}
