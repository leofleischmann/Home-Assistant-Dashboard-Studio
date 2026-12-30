import { useEntity, useEntityActions, useNumber, useSelect } from '../../../hass/hooks';
import { entityDisplayName } from '../../../format';
import { Slider } from '../../Slider';

export function InputBooleanTile({
  entityId,
  label,
}: {
  entityId: string;
  label?: string;
}) {
  const actions = useEntityActions(entityId);
  const name = label ?? entityDisplayName(actions.entity, entityId);

  return (
    <button
      type="button"
      className={`rd-card rd-bool-tile ${actions.isOn ? 'is-on' : ''}`}
      disabled={!actions.isAvailable}
      onClick={() => actions.toggle()}
    >
      <span className="rd-bool-tile__name">{name}</span>
      <span className="rd-bool-tile__state">{actions.isOn ? 'An' : 'Aus'}</span>
    </button>
  );
}

/** Dropdown for `input_select` or `select.*` entities. */
export function SelectCard({
  entityId,
  label,
}: {
  entityId: string;
  label?: string;
}) {
  const entity = useEntity(entityId);
  const select = useSelect(entityId);

  return (
    <div className="rd-card rd-select">
      <span className="rd-select__name">{label ?? entityDisplayName(entity, entityId)}</span>
      <select
        className="rd-select__input"
        value={select.value ?? ''}
        disabled={select.disabled || !select.supported}
        onChange={(e) => void select.set(e.target.value)}
      >
        {select.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The main number of an entity: input_number, light brightness, volume, … */
export function NumberSlider({
  entityId,
  label,
  min,
  max,
  step,
}: {
  entityId: string;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  /** @deprecated No longer needed, dragging sends sparingly by itself. */
  debounceMs?: number;
}) {
  const entity = useEntity(entityId);
  const control = useNumber(entityId);
  const name = label ?? entityDisplayName(entity, entityId);

  return (
    <div className="rd-card rd-slider">
      <div className="rd-slider__head">
        <span className="rd-slider__name">{name}</span>
        <span className="rd-slider__value">{control.text}</span>
      </div>
      <Slider
        {...control}
        label={name}
        min={min ?? control.min}
        max={max ?? control.max}
        step={step ?? control.step}
      />
    </div>
  );
}
