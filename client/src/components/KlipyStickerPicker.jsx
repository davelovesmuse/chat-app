import { useEffect, useState } from 'react';
import { fetchTrendingStickers, searchStickers } from '../api.js';
import { useAuthStore } from '../store.js';

export const KLIPY_STICKER_PREFIX = '__klipy_sticker__:';

export function KlipyStickerMessage({ content }) {
  if (typeof content !== 'string' || !content.startsWith(KLIPY_STICKER_PREFIX)) return <>{content}</>;
  try {
    const sticker = JSON.parse(content.slice(KLIPY_STICKER_PREFIX.length));
    if (!sticker.url || !sticker.url.startsWith('https://')) return <>{content}</>;
    return <img src={sticker.url} alt={sticker.title || 'Sticker'} title={sticker.title || 'Sticker'} loading="lazy" style={{ width: '160px', maxWidth: '100%', height: 'auto', display: 'block' }} />;
  } catch {
    return <>{content}</>;
  }
}

  } }  export default function KlipyStickerPicker({ onPick, builtIn }) {
  const token = useAuthStore((state) => state.token);
  const [tab, setTab] = useState('trending');
  const [query, setQuery] = useState('');
  const [stickers, setStickers] = useState([]);
  const [status, setStatus] = useState('Loading trending stickers…');

  useEffect(() => {
    if (tab === 'built-in') return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setStatus(tab === 'search' ? 'Searching stickers…' : 'Loading trending stickers…');
      try {
        const data = tab === 'search'
          ? (query.trim() ? await searchStickers(token, query.trim()) : { stickers: [] })
          : await fetchTrendingStickers(token);
        if (cancelled) return;
        const list = Array.isArray(data.stickers) ? data.stickers : [];
        setStickers(list);
        setStatus(list.length ? '' : (tab === 'search' && !query.trim() ? 'Type to search stickers.' : 'No stickers found. Try the built-in pack.'));
      } catch {
        if (!cancelled) { setStickers([]); setStatus('Stickers unavailable. Try the built-in pack.'); }
      }
    }, tab === 'search' ? 350 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tab, query, token]);

  return (
    <div className="sticker-picker" aria-label="Sticker picker">
      <div className="sticker-picker-tabs" role="tablist" aria-label="Sticker sources">
        <button type="button" role="tab" aria-selected={tab === 'trending'} onClick={() => setTab('trending')}>Trending</button>
        <button type="button" role="tab" aria-selected={tab === 'search'} onClick={() => setTab('search')}>Search</button>
        <button type="button" role="tab" aria-selected={tab === 'built-in'} onClick={() => setTab('built-in')}>Built-in</button>
      </div>
      {tab === 'search' && (
        <input aria-label="Search stickers" placeholder="Search stickers" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
      )}
      {tab === 'built-in' ? builtIn : (
        <>
          {status && <p>{status}</p>}
          <div className="sticker-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', maxHeight: '320px', overflowY: 'auto' }}>
            {stickers.map((sticker) => (
              <button key={sticker.id} type="button" title={sticker.title} aria-label={'Send sticker: ' + sticker.title} onClick={() => onPick(KLIPY_STICKER_PREFIX + JSON.stringify({ url: sticker.url, title: sticker.title }))}>
                <img src={sticker.previewUrl || sticker.url} alt={sticker.title} loading="lazy" style={{ width: '100%', height: '80px', objectFit: 'contain' }} />
              </button>
            ))}
          </div>
          <small>Powered by KLIPY</small>
        </>
      )}
    </div>
  );
}
}
