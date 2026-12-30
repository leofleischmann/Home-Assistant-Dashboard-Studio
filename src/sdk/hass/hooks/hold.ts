import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

/** Moving further than this is scrolling, not pressing. */
const MOVE_TOLERANCE_PX = 9;

export type UseHoldOptions = {
  onTap?: () => void;
  onHold: () => void;
  /** How long a long press takes (default 450 ms). */
  ms?: number;
};

export type UseHoldResult = {
  /** The finger is down and the long press may still happen. */
  holding: boolean;
  /** Spread onto the button. */
  handlers: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: () => void;
    onPointerLeave: () => void;
    onPointerCancel: () => void;
    onClick: () => void;
    onContextMenu: (event: MouseEvent) => void;
  };
};

/**
 * Tap and long press on one button. The click that follows a long press is
 * swallowed, and a finger that starts scrolling triggers neither.
 */
export function useHold({ onTap, onHold, ms = 450 }: UseHoldOptions): UseHoldResult {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const [holding, setHolding] = useState(false);

  const stop = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    holding,
    handlers: {
      onPointerDown: (event) => {
        held.current = false;
        if (event.button !== 0) return;
        origin.current = { x: event.clientX, y: event.clientY };
        setHolding(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          held.current = true;
          stop();
          onHold();
        }, ms);
      },
      onPointerMove: (event) => {
        if (timer.current === undefined) return;
        const { x, y } = origin.current;
        if (Math.hypot(event.clientX - x, event.clientY - y) > MOVE_TOLERANCE_PX) stop();
      },
      onPointerUp: stop,
      onPointerLeave: stop,
      onPointerCancel: stop,
      onClick: () => {
        if (held.current) held.current = false;
        else onTap?.();
      },
      onContextMenu: (event) => event.preventDefault(),
    },
  };
}
