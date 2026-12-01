import { useEffect, useState } from 'react';

/**
 * A progress bar for any wait. With value/max it shows real progress. With an
 * estimate it fills towards (but never reaches) the end over about that long,
 * which is honest for engine thinking whose length is not known in advance.
 * Without either it shows a moving bar.
 */
export function Waiting({ label, value, max, estimateMs, testId }: { label?: string; value?: number; max?: number; estimateMs?: number; testId?: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (value !== undefined || !estimateMs) return;
    const start = performance.now();
    let raf = 0;
    const tick = () => { setElapsed(performance.now() - start); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [estimateMs, value === undefined]);
  const fraction = value !== undefined && max ? Math.min(1, value / max)
    : estimateMs ? Math.min(0.95, 1 - Math.exp(-elapsed / estimateMs)) : undefined;
  return (
    <div className="waiting" role="status" aria-live="polite" data-testid={testId}>
      {label && <span className="waiting-label">{label}</span>}
      <div className={fraction === undefined ? 'bar-wait indeterminate' : 'bar-wait'} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction === undefined ? undefined : Math.round(fraction * 100)} aria-label={label ?? 'Working'}>
        <span style={fraction === undefined ? undefined : { width: `${Math.max(2, fraction * 100)}%` }} />
      </div>
    </div>
  );
}
