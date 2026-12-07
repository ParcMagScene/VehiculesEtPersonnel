// ═══════════════════════════════════════════════════════════════
// MobileSonosFavorites — Liste scrollable des favoris (mobile)
// ═══════════════════════════════════════════════════════════════

import { Heart, Music } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';

import RadioLogo from '@/components/sonos/RadioLogo';
import { Button, Input } from '@/design-system';

function MobileSonosFavorites({
  favorites,
  favoritesLoading,
  loadFavorites,
  playFavorite,
  nowPlaying,
  isAdmin,
}) {
  const [search, setSearch] = useState('');
  const autoLoadedRef = useRef(false);

  // Auto-load des favoris au montage, une seule fois : une réponse vide ne doit
  // pas relancer l'appel (Sonos injoignable = boucle de requêtes à l'infini).
  useEffect(() => {
    if (autoLoadedRef.current) return;
    if (favorites.length === 0 && !favoritesLoading) {
      autoLoadedRef.current = true;
      loadFavorites();
    }
  }, [favorites.length, favoritesLoading, loadFavorites]);

  if (!isAdmin) return null;

  const filtered = search
    ? favorites.filter((f) => f.title?.toLowerCase().includes(search.toLowerCase()))
    : favorites;

  const currentTitle = nowPlaying?.title;

  return (
    <div className="mobile-sonos-favorites">
      <div className="mobile-sonos-fav-header">
        <span>
          <Heart size={14} /> Favoris
        </span>
        <span style={{ fontSize: '0.75rem', color: 'var(--theme-text-muted)' }}>
          {favorites.length}
        </span>
      </div>

      {favorites.length > 5 && (
        <div className="mobile-sonos-search">
          <Input
            type="text"
            placeholder="Rechercher…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            size="sm"
          />
        </div>
      )}

      <div className="mobile-sonos-fav-list">
        {favoritesLoading ? (
          <span className="mobile-sonos-fav-empty">Chargement…</span>
        ) : filtered.length === 0 ? (
          <span className="mobile-sonos-fav-empty">
            {search ? 'Aucun favori trouvé' : 'Aucun favori configuré'}
          </span>
        ) : (
          filtered.map((fav, i) => (
            <Button
              type="button"
              key={i}
              className={`mobile-sonos-fav-item${currentTitle === fav.title ? ' mobile-sonos-fav-playing' : ''}`}
              onClick={() => playFavorite(fav)}
            >
              <RadioLogo
                src={fav.albumArtURI}
                alt=""
                className="mobile-sonos-fav-art"
                placeholderClassName="mobile-sonos-fav-art"
                placeholder={<Music size={20} />}
              />
              <span className="mobile-sonos-fav-title">{fav.title}</span>
            </Button>
          ))
        )}
      </div>
    </div>
  );
}

export default memo(MobileSonosFavorites);
