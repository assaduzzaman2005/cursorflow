import type { CSSProperties, ReactNode } from 'react';

export interface SliderProps {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  disabled?: boolean;
  tone?: 'blue' | 'amber' | 'slate';
  hint?: ReactNode;
  ariaLabel?: string;
}

export function Slider({ label, value, min, max, step = 1, onChange, format, disabled, tone = 'blue', hint, ariaLabel }: SliderProps) {
  const safe = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  const pct = max > min ? ((safe - min) / (max - min)) * 100 : 0;
  const style = { '--range-pct': `${pct}%` } as CSSProperties;
  return (
    <div className={disabled ? 'opacity-55' : undefined}>
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <span className="text-[12px] font-medium text-slate-300 truncate">{label}</span>
        <span className="font-mono text-[11px] text-slate-400 tnum shrink-0">{format ? format(safe) : safe}</span>
      </div>
      <input
        type="range"
        aria-label={ariaLabel || (typeof label === 'string' ? label : undefined)}
        className={`cf-range ${tone === 'amber' ? 'amber' : tone === 'slate' ? 'slate' : ''}`}
        min={min}
        max={max}
        step={step}
        value={safe}
        disabled={disabled}
        style={style}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint ? <div className="hint mt-1">{hint}</div> : null}
    </div>
  );
}

export interface ToggleProps {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  hint?: ReactNode;
}

export function Toggle({ label, checked, onChange, disabled, hint }: ToggleProps) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-slate-300 leading-tight">{label}</div>
        {hint ? <div className="hint mt-0.5">{hint}</div> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : undefined}
        className="switch"
        data-on={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string | number> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  tone?: 'blue' | 'amber';
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function Segmented<T extends string | number>({ options, value, onChange, tone, disabled, ariaLabel, className }: SegmentedProps<T>) {
  return (
    <div className={`seg ${tone === 'amber' ? 'amber' : tone === 'blue' ? 'blue' : ''} ${className || ''}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          data-active={o.value === value}
          title={o.title}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h3 className="section-title">{title}</h3>
        {right}
      </div>
      <div className="space-y-3.5">{children}</div>
    </section>
  );
}

export function Row({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-slate-300">{label}</span>
        {children}
      </div>
      {hint ? <div className="hint mt-1">{hint}</div> : null}
    </div>
  );
}
