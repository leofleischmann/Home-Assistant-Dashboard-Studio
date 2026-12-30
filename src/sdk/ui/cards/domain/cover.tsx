import { useCover } from '../../../hass/hooks';
import { stateLabel } from '../../../format';
import { Slider } from '../../Slider';

export function CoverCard({
  entityId,
  label,
}: {
  entityId: string;
  label?: string;
}) {
  const cover = useCover(entityId);
  const { available, position } = cover;
  const state = stateLabel(cover.moving ?? cover.entity?.state, 'cover');

  return (
    <div className="rd-card rd-cover">
      <div className="rd-cover__head">
        <span className="rd-cover__name">{label ?? cover.name}</span>
        <span className={`rd-cover__state ${cover.isOpen ? 'is-open' : ''}`}>
          {position.supported && available ? `${state} · ${position.text}` : state}
        </span>
      </div>
      <Slider {...position} />
      <div className="rd-cover__actions">
        <button className="rd-cover__btn" disabled={!available} onClick={cover.open}>
          ↑ Offen
        </button>
        <button className="rd-cover__btn" disabled={!available} onClick={cover.stop}>
          ■ Stop
        </button>
        <button className="rd-cover__btn" disabled={!available} onClick={cover.close}>
          ↓ Zu
        </button>
      </div>
    </div>
  );
}
