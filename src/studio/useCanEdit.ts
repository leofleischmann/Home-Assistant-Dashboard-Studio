import { useSyncExternalStore } from 'react';
import { hassStore } from '../sdk/hass/stores/hassStore';

/**
 * Whether to offer editing. Dashboard code runs with the permissions of whoever
 * opens it, so the integration only accepts changes from admins; this just
 * keeps controls out of sight that would be refused anyway.
 */
export function useCanEdit(): boolean {
  return useSyncExternalStore(
    hassStore.subscribeHassMeta,
    () => hassStore.getHass()?.user?.is_admin !== false,
  );
}
