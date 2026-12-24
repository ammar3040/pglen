import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, PlugZap, Sparkles, X } from 'lucide-react';
import type { ColorTab } from '../../server/types';

export interface TourStep {
  id: string;
  target: string;
  title: string;
  body: string;
  placement: 'bottom' | 'right' | 'left' | 'top';
  pills?: Array<{ label: string; color: string; tab?: ColorTab }>;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'envs',
    target: '[data-tour="envs"]',
    title: '1 · Separate environments',
    body: 'Switch between Local Dev IP, Staging IP, and Live / Prod IP. Each environment keeps its own credentials, pins, and memory cache safely on your computer.',
    placement: 'bottom',
  },
  {
    id: 'sidebar',
    target: '[data-tour="sidebar"]',
    title: '2 · Tables sidebar & pinning',
    body: 'Filter tables instantly with "/", toggle "Only changed" to focus on active tables, pin favorites across All envs or This env, and check the tracking meter below. Internal/migration tables stay hidden by default.',
    placement: 'right',
  },
  {
    id: 'tabs',
    target: '[data-tour="tabs"]',
    title: '3 · Change color tabs',
    body: 'Every write source gets its own color so you spot what changed at a glance. Click any tab below to try filtering the sample table live:',
    placement: 'bottom',
    pills: [
      { label: 'Added', color: 'var(--added)', tab: 'new_row' },
      { label: 'Manual', color: 'var(--modified)', tab: 'manual_edit' },
      { label: 'Sync', color: 'var(--sync)', tab: 'mysql_sync' },
      { label: 'API', color: 'var(--api)', tab: 'app_write' },
      { label: 'Deleted', color: 'var(--deleted)', tab: 'deleted' },
    ],
  },
  {
    id: 'grid',
    target: '[data-tour="grid"]',
    title: '4 · Exact cell-level diffs',
    body: 'Modified cells show the previous value struck through right next to the new value (like role: editor → admin). Press Enter in the search box to search the whole PostgreSQL table.',
    placement: 'top',
  },
  {
    id: 'panel-row',
    target: '[data-tour="panel"]',
    title: '5 · Row inspector drawer',
    body: 'Click any row or highlighted cell to inspect its full before/after diff, copy clean JSON or SQL statements, and view chronological event history for that row.',
    placement: 'left',
  },
  {
    id: 'panel-timeline',
    target: '[data-tour="panel"]',
    title: '6 · Cross-table Timeline feed',
    body: 'Switch the right panel to Timeline to stream recent changes across every tracked table, filter by source or operation, hide noisy heartbeats, and click any event to jump straight to that table.',
    placement: 'left',
  },
  {
    id: 'tracker',
    target: '[data-tour="tracker"]',
    title: '7 · Zero extra app tables',
    body: 'Untracked tables like public.invoices display an "Attach trigger" banner. Installing triggers creates 0 tables in your public/app schemas — history stays isolated in jd_inspector and can be uninstalled anytime.',
    placement: 'bottom',
  },
];

interface Props {
  stepIndex: number;
  onChangeStep: (idx: number) => void;
  onSelectTab: (tab: ColorTab) => void;
  onClose: () => void;
  onConnect: () => void;
}

export function DemoTour({ stepIndex, onChangeStep, onSelectTab, onClose, onConnect }: Props) {
  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0]!;
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const measure = () => {
      const el = document.querySelector(step.target);
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const appEl = document.querySelector('.app');
      const appRect = appEl?.getBoundingClientRect();
      if (!appRect || r.width === 0 || r.height === 0) {
        setRect(null);
        return;
      }
      setRect(
        new DOMRect(
          r.left - appRect.left,
          r.top - appRect.top,
          r.width,
          r.height,
        ),
      );
    };

    const raf = requestAnimationFrame(() => window.setTimeout(measure, 60));
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [step.target, stepIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && stepIndex < TOUR_STEPS.length - 1) onChangeStep(stepIndex + 1);
      else if (e.key === 'ArrowLeft' && stepIndex > 0) onChangeStep(stepIndex - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepIndex, onChangeStep, onClose]);

  const isLast = stepIndex >= TOUR_STEPS.length - 1;

  // Dock the tour card cleanly inside the .app frame so it never clips outside rounded corners
  const cardStyle: React.CSSProperties = { bottom: 48, right: 20 };
  if (step.placement === 'left') {
    cardStyle.right = 376;
    cardStyle.bottom = 52;
  } else if (step.placement === 'right') {
    cardStyle.right = 'auto';
    cardStyle.left = 290;
    cardStyle.bottom = 52;
  }

  return (
    <>
      {rect && (
        <div
          className="tour-ring"
          aria-hidden="true"
          style={{
            left: Math.max(2, rect.left - 3),
            top: Math.max(2, rect.top - 3),
            width: rect.width + 6,
            height: rect.height + 6,
          }}
        />
      )}

      <div className="tour-card" role="dialog" aria-live="polite" aria-label={step.title} style={cardStyle}>
        <div className="tour-head">
          <span className="tour-badge">
            <Sparkles size={12} /> Demo tour · {stepIndex + 1}/{TOUR_STEPS.length}
          </span>
          <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={onClose} aria-label="Close tour">
            <X size={14} />
          </button>
        </div>

        <h3>{step.title}</h3>
        <p>{step.body}</p>

        {step.pills && (
          <div className="tour-pills">
            {step.pills.map((p) => (
              <button
                key={p.label}
                type="button"
                className="tour-pill"
                onClick={() => p.tab && onSelectTab(p.tab)}
              >
                <i style={{ background: p.color }} />
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="tour-foot">
          <div className="tour-dots" aria-hidden="true">
            {TOUR_STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={i === stepIndex ? 'on' : undefined}
                aria-label={`Go to step ${i + 1}`}
                onClick={() => onChangeStep(i)}
              />
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {stepIndex > 0 && (
              <button type="button" className="btn sm ghost" onClick={() => onChangeStep(stepIndex - 1)}>
                <ChevronLeft size={13} /> Back
              </button>
            )}
            {isLast ? (
              <button type="button" className="btn sm primary" onClick={onConnect}>
                <PlugZap size={13} /> Connect DB
              </button>
            ) : (
              <button type="button" className="btn sm primary" onClick={() => onChangeStep(stepIndex + 1)}>
                Next <ChevronRight size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
