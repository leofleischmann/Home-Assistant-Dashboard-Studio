import { useFan } from '../../../hass/hooks';
import { Slider } from '../../Slider';

/** Fan — toggle and optional speed percentage. */
export function FanCard({
  entityId,
  label,
}: {
  entityId: string;
  label?: string;
}) {
  const fan = useFan(entityId);
  const name = label ?? fan.name;

  return (
    <div className="rd-card rd-fan">
      <div className="rd-fan__head">
        <span className="rd-fan__name">{name}</span>
        <button
          type="button"
          className={`rd-switch ${fan.on ? 'is-on' : ''}`}
          disabled={!fan.available}
          aria-label={`${name} schalten`}
          aria-pressed={fan.on}
          onClick={fan.toggle}
        >
          <span className="rd-switch__knob" />
        </button>
      </div>
      {fan.speed.supported && (
        <div className="rd-fan__speed">
          <span>{fan.speed.text}</span>
          <Slider {...fan.speed} />
        </div>
      )}
    </div>
  );
}
