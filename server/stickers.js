// KLIPY sticker proxy. The API key stays server-side in KLIPY_API_KEY.
function pickFile(file) {
  const sizes = ['md', 'sm', 'hd', 'xs'];
  const formats = ['webp', 'gif', 'png'];
  for (const size of sizes) {
    for (const format of formats) {
      const entry = file && file[size] && file[size][format];
      if (entry && typeof entry.url === 'string' && entry.url.startsWith('https://')) {
        return { url: entry.url, width: entry.width || null, height: entry.height || null };
      }
    }
  }
  return null;
}

function normalise(payload) {
  const items = payload && payload.data && Array.isArray(payload.data.data) ? payload.data.data : [];
  return items.map((item) => {
    const picked = pickFile(item.file);
    if (!picked) return null;
    return {
      id: String(item.id || item.slug || picked.url),
      title: item.title || item.slug || 'Sticker',
      url: picked.url,
      previewUrl: picked.url,
      width: picked.width,
      height: picked.height,
    };
  }).filter(Boolean);
}

export function registerStickerRoutes(app, { auth, limiter }) {
  const stickerLimiter = limiter(120);
  async function proxy(kind, req, res) {
    const key = process.env.KLIPY_API_KEY;
    if (!key) return res.status(503).json({ error: 'Stickers are not configured', stickers: [] });
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (kind === 'search' && !q) return res.json({ stickers: [] });
    const params = new URLSearchParams({
      page: '1',
      per_page: '24',
      customer_id: String(req.user && (req.user.id || req.user.userId || req.user.username) || 'chat-app'),
      locale: 'en_GB',
      content_filter: 'medium',
    });
    if (kind === 'search') params.set('q', q);
    try {
      const upstream = await fetch(
        'https://api.klipy.com/api/v1/' + encodeURIComponent(key) + '/stickers/' + kind + '?' + params.toString(),
        { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) }
      );
      if (!upstream.ok) return res.status(502).json({ error: 'Sticker service unavailable', stickers: [] });
      const payload = await upstream.json();
      return res.json({ stickers: normalise(payload) });
    } catch {
      return res.status(502).json({ error: 'Sticker service unavailable', stickers: [] });
    }
  }
  app.get('/api/stickers/trending', auth, stickerLimiter, (req, res) => proxy('trending', req, res));
  app.get('/api/stickers/search', auth, stickerLimiter, (req, res) => proxy('search', req, res));
}
