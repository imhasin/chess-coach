import { useEffect, useState, type ReactNode } from 'react';

export type CoachStatus = { kind: 'good' | 'bad' | 'turn' | 'info'; text: string };

/** The coach's face: an original drawing (a knight in a circle), not anyone's mascot. */
export function CoachAvatar() {
  return (
    <svg className="coach-avatar" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="31" fill="var(--accent)" />
      <path d="M22 50h22v-4H40c-.6-5 1.4-9.6 5-13.8 2.4-2.8 2.2-7.2-.8-9.6l-5.4-4.4-1.2-4.2-3.2 3.4c-6.4.4-11.6 5-13 11.4l-.6 2.6c-.3 1.4.8 2.6 2.2 2.6h2.4l3-2.6 1.6 1.4c-3 3.4-5.6 7.2-6.4 11.8H22z" fill="#fff" />
      <circle cx="35.5" cy="24.5" r="1.8" fill="var(--accent)" />
    </svg>
  );
}

const ICON: Record<CoachStatus['kind'], ReactNode> = {
  good: <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#2f8f5b" /><path d="M5.5 10.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  bad: <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#c8453c" /><path d="M6.5 6.5l7 7M13.5 6.5l-7 7" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></svg>,
  turn: <svg viewBox="0 0 20 20"><rect x="2" y="2" width="16" height="16" rx="3" fill="currentColor" /></svg>,
  info: <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="var(--accent)" /><path d="M10 9v5M10 6v.5" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" /></svg>,
};

/** Reveals text quickly, like someone typing; instantly when reduced motion is asked for. */
function useTyped(text: string) {
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [n, setN] = useState(reduce ? text.length : 0);
  useEffect(() => {
    if (reduce) { setN(text.length); return; }
    setN(0);
    const step = Math.max(2, Math.ceil(text.length / 45));
    const t = setInterval(() => setN((x) => { if (x + step >= text.length) { clearInterval(t); return text.length; } return x + step; }), 16);
    return () => clearInterval(t);
  }, [text]);
  return text.slice(0, n);
}

/**
 * The coach and a speech bubble: one status line (whose move, right or wrong)
 * and the explanation. The full text is always there for screen readers.
 */
export function Coach({ status, message, color, children }: { status?: CoachStatus; message: string; color?: 'w' | 'b'; children?: ReactNode }) {
  const typed = useTyped(message);
  return (
    <div className="coach">
      <CoachAvatar />
      <div className="bubble" role="status" aria-live="polite">
        {status && <p className={`bubble-status ${status.kind}${status.kind === 'turn' && color === 'b' ? ' black' : ''}`}><span className="bubble-icon" aria-hidden="true">{ICON[status.kind]}</span>{status.text}</p>}
        <p className="bubble-text" aria-hidden="true">{typed}<span className="bubble-rest">{message.slice(typed.length)}</span></p>
        <p className="visually-hidden">{message}</p>
        {children}
      </div>
    </div>
  );
}
