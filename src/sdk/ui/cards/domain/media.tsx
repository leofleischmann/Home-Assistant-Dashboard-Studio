import { useMediaPlayer } from '../../../hass/hooks';
import { Slider } from '../../Slider';

export function MediaPlayerCard({
  entityId,
  label,
}: {
  entityId: string;
  label?: string;
}) {
  const player = useMediaPlayer(entityId);
  const { artist, playing, volume } = player;

  return (
    <div className="rd-card rd-media">
      <div className="rd-media__head">
        <span className="rd-media__name">{label ?? player.name}</span>
        <button
          className={`rd-media__play ${playing ? 'is-playing' : ''}`}
          disabled={!player.available}
          aria-label={playing ? 'Pause' : 'Abspielen'}
          onClick={player.playPause}
        >
          {playing ? '⏸' : '▶'}
        </button>
      </div>
      <div className="rd-media__track">
        <span className="rd-media__title">{player.title ?? '–'}</span>
        {artist && <span className="rd-media__artist">{artist}</span>}
      </div>
      {volume.supported && (
        <div className="rd-media__vol">
          <span className="rd-media__vol-label">🔊 {volume.text}</span>
          <Slider {...volume} />
        </div>
      )}
    </div>
  );
}
