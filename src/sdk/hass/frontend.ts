// Things only the surrounding Home Assistant frontend can do.

export type HapticKind = 'success' | 'warning' | 'failure' | 'light' | 'medium' | 'heavy' | 'selection';

/** Short buzz in the Home Assistant app. In a browser nothing happens. */
export function haptic(kind: HapticKind = 'light'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('haptic', { detail: kind }));
}

/**
 * Open Home Assistant's own dialog for an entity. In the local preview nobody
 * listens, so nothing happens there.
 */
export function openMoreInfo(entityId: string): void {
  if (typeof document === 'undefined' || !entityId) return;
  document.querySelector('home-assistant')?.dispatchEvent(
    new CustomEvent('hass-more-info', { detail: { entityId }, bubbles: true, composed: true }),
  );
}
