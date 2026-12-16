// ═══════════════════════════════════════════════════════════════
// MobileSonosNowPlaying — Affichage lecture en cours (mobile)
// Pochette large, swipe gauche/droite = next/prev
// ═══════════════════════════════════════════════════════════════

import { Disc, Music, Pause } from 'lucide-react';
import { memo, useRef } from 'react';

import RadioLogo from '@/components/sonos/RadioLogo';
import { InlineAlert } from '@/design-system';

function MobileSonosNowPlaying({ displayState, onNext, onPrevious, isAdmin = false }) {
  const touchStartX = useRef(null);

  if (!displayState) return null;

  if (displayState.error) {
    return <InlineAlert>{displayState.error}</InlineAlert>;
  }

  if (!displayState.playing && displayState.state !== 'paused') {
    return (
      <div className="mobile-sonos-stopped">
        <Music size={40} />
        <span>Aucune lecture en cours</span>
        <span style={{ fontSize: '0.75rem' }}>({displayState.state || 'arrêté'})</span>
      </div>
    );
  }

  const handleTouchStartArt = (e) => {
    touchStartX.current = e.touches[0].clientX;
  };
  const handleTouchEndArt = (e) => {
    if (touchStartX.current == null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (isAdmin && Math.abs(dx) > 60) {
      dx < 0 ? onNext?.() : onPrevious?.();
    }
  };

  return (
    <div className="mobile-sonos-now">
      <div
        className="mobile-sonos-art-wrap"
        onTouchStart={isAdmin ? handleTouchStartArt : undefined}
        onTouchEnd={isAdmin ? handleTouchEndArt : undefined}
      >
        <RadioLogo
          src={displayState.albumArtURI}
          fallbackSrc={displayState.service?.logo || ''}
          alt="Album art"
          className="mobile-sonos-art"
          placeholderClassName="mobile-sonos-art-placeholder"
          placeholder={<Music size={64} />}
        />
      </div>
      <div className="mobile-sonos-title">{displayState.title}</div>
      <div className="mobile-sonos-artist">{displayState.artist}</div>
      {displayState.album && <div className="mobile-sonos-album">{displayState.album}</div>}
      <div className="mobile-sonos-state-badge">
        {displayState.playing ? (
          <>
            <Disc size={14} className="sonos-spinning" /> En lecture
          </>
        ) : (
          <>
            <Pause size={14} /> En pause
          </>
        )}
      </div>
    </div>
  );
}

export default memo(MobileSonosNowPlaying);
