import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { NumberControl } from '../hass/hooks';
import { snapToStep } from '../hass/sources/controlFields';
import './Slider.css';

export type SliderProps = Pick<NumberControl, 'value' | 'min' | 'max' | 'onInput' | 'onChange'> &
  Partial<Pick<NumberControl, 'step' | 'label' | 'text' | 'track' | 'active' | 'disabled' | 'supported' | 'onCancel'>> & {
    /** Fill colour (default: the accent colour). */
    color?: string;
    className?: string;
    style?: CSSProperties;
  };

const PAGE_STEPS: Record<string, number> = { PageUp: 1, PageDown: -1 };
const ARROW_STEPS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

/**
 * A thick slider for the finger: tap anywhere or drag. Takes what the control
 * hooks return: `<Slider {...light.brightness} />`. A device that lacks the
 * feature gets no slider. Size and shape: `--rd-control-height`, `--rd-control-radius`,
 * `--rd-control-track`.
 */
export function Slider({
  value, min, max, step = 1, label, text, track, color, active = false, disabled = false, supported = true,
  onInput, onChange, onCancel, className, style,
}: SliderProps) {
  const pointer = useRef<number | null>(null);
  /** Value reached with the keyboard while a key is down. */
  const keyed = useRef<number | null>(null);
  if (!supported) return null;

  const ratio = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  const snap = (raw: number) => snapToStep(raw, { min, max, step });
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    return snap(min + (width > 0 ? (event.clientX - left) / width : 0) * (max - min));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0 || pointer.current !== null) return;
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    onInput(at(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (pointer.current === event.pointerId) onInput(at(event));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    onChange(at(event));
  };
  // The browser took the finger over for scrolling: that was no input.
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    if (onCancel) onCancel();
    else onChange(value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = (ARROW_STEPS[event.key] ?? 0) * step + (PAGE_STEPS[event.key] ?? 0) * Math.max(step, (max - min) / 10);
    const next = event.key === 'Home' ? min : event.key === 'End' ? max : by ? snap((keyed.current ?? value) + by) : null;
    if (disabled || next === null) return;
    event.preventDefault();
    keyed.current = next;
    onInput(next);
  };
  const finishKeys = () => {
    const reached = keyed.current;
    keyed.current = null;
    if (reached !== null) onChange(reached);
  };

  return (
    <div
      className={['rd-control', track && 'has-track', active && 'is-active', disabled && 'is-disabled', className].filter(Boolean).join(' ')}
      style={{ '--rd-control-ratio': ratio, ...(track && { '--rd-control-image': track }), ...(color && { '--rd-control-fill': color }), ...style } as CSSProperties}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={text}
      aria-disabled={disabled || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onKeyUp={finishKeys}
      onBlur={finishKeys}
    >
      <span className={track ? 'rd-control__cursor' : 'rd-control__fill'} aria-hidden />
    </div>
  );
}
