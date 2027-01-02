// VITE_API_URL is the API origin (also used for the socket connection),
// e.g. https://chat-api-jldy.onrender.com -- REST routes live under /api.
const rawApiUrl = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const API_BASE = !rawApiUrl ? '/api' : rawApiUrl.endsWith('/api') ? rawApiUrl : rawApiUrl + '/api';
const getHeaders = (token) => ({
  'Content-Type': 'application/json',
  ...(token && { Authorization: `Bearer ${token}` })
});
async function request(path, options = {}, retried = false) { if (!retried && !path.startsWith('/auth/')) { try { const saved = JSON.parse(localStorage.getItem('chat-auth') || '{}'); const fresh = saved?.state?.token; if (fresh && options.headers?.Authorization) options = { ...options, headers: { ...options.headers, Authorization: `Bearer ${fresh}` } }; } catch {} }
  const res = await fetch(`${API_BASE}${path}`, options);
  const data = await res.json().catch(() => ({})); if (res.status === 401 && !retried && !path.startsWith('/auth/')) { try { const saved = JSON.parse(localStorage.getItem('chat-auth') || '{}'); const refreshToken = saved?.state?.refreshToken; if (refreshToken) { const rr = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', headers: getHeaders(), body: JSON.stringify({ refreshToken }) }); const rd = await rr.json().catch(() => ({})); if (rr.ok && rd.token) { saved.state = { ...saved.state, token: rd.token, refreshToken: rd.refreshToken, user: rd.user || saved.state.user }; localStorage.setItem('chat-auth', JSON.stringify(saved)); return request(path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${rd.token}` } }, true); } } } catch {} }
  if (Array.isArray(data)) return data;
  return { ...data, ok: res.ok, status: res.status };
}
let turnstileToken = ''; export const setTurnstileToken = (t) => { turnstileToken = t || ''; }; const TURNSTILE_PATHS = new Set(['/auth/register', '/auth/verify-otp', '/auth/resend-otp', '/auth/login', '/auth/forgot-password', '/auth/reset-password']); const post = async (path, body, token) => { if (!TURNSTILE_PATHS.has(path)) return request(path, { method: 'POST', headers: getHeaders(token), body: JSON.stringify(body || {}) }); if (import.meta.env.VITE_TURNSTILE_SITE_KEY && !turnstileToken) throw new Error('Please complete the captcha verification.'); try { return await request(path, { method: 'POST', headers: getHeaders(token), body: JSON.stringify({ ...(body || {}), turnstileToken }) }); } finally { turnstileToken = ''; if (typeof window !== 'undefined') window.dispatchEvent(new Event('turnstile-reset')); } };

export const register = (username, email, password) => post('/auth/register', { username, email, password });
export const verifyOtp = (email, otp) => post('/auth/verify-otp', { email, otp });
export const resendOtp = (email) => post('/auth/resend-otp', { email });
export const login = (username, password) => post('/auth/login', { username, password }); export const forgotPassword = (email) => post('/auth/forgot-password', { email }); export const resetPassword = (email, code, password) => post('/auth/reset-password', { email, code, password }); export const logoutApi = (token, refreshToken) => post('/auth/logout', { refreshToken }, token); export const saveKeyBackup = (token, blob) => request('/users/me/key-backup', { method: 'PUT', headers: getHeaders(token), body: JSON.stringify({ blob }) }); export const fetchKeyBackup = (token) => request('/users/me/key-backup', { headers: getHeaders(token) });
export const fetchRooms = (token) => request('/rooms', { headers: getHeaders(token) });
export const createRoom = (token, name, description, password) => post('/rooms', { name, description, ...(password ? { password } : {}) }, token);
export const joinRoom = (token, roomId, password) => post(`/rooms/${roomId}/join`, password ? { password } : {}, token);
export const leaveRoom = (token, roomId) => post(`/rooms/${roomId}/leave`, {}, token);
export const deleteRoom = (token, roomId, confirmName) => request(`/rooms/${roomId}`, { method: 'DELETE', headers: getHeaders(token), body: JSON.stringify({ confirmName }) }); export const fetchMessages = (token, roomId) => request(`/messages/${roomId}`, { headers: getHeaders(token) });
export async function uploadFile(token, roomId, file, content='') {
  const form = new FormData(); form.append('file', file); if (content) form.append('content', content);
  const res = await fetch(`${API_BASE}/rooms/${encodeURIComponent(roomId)}/messages/file`, { method:'POST', headers:{ Authorization:`Bearer ${token}` }, body:form });
  const data = await res.json().catch(()=>({})); if (!res.ok) throw new Error(data.error || 'Upload failed'); return data;
}
export async function fetchAttachmentBlob(token, fileId, download=false) {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}${download?'?download=1':''}`, { headers:{ Authorization:`Bearer ${token}` } });
  if (!res.ok) { const d=await res.json().catch(()=>({})); throw new Error(d.error||'Could not load file'); }
  return res.blob();
}

// --- E2EE key distribution (public keys + wrapped room keys only) ---
export const uploadPublicKey = (token, publicKey) => request('/users/me/public-key', { method: 'PUT', headers: getHeaders(token), body: JSON.stringify({ publicKey }) });
export const fetchRoomKeys = (token, roomId) => request(`/rooms/${roomId}/keys`, { headers: getHeaders(token) });
export async function postWrappedKeys(token, roomId, keyId, wrappedKeys, opts={}) {
  const res = await post(`/rooms/${roomId}/keys`, { keyId, wrappedKeys, ...opts }, token);
  if (!res.ok) throw new Error(res.error || 'Could not share room key');
  return res;
}
export const requestRoomKey = (token, roomId) => post(`/rooms/${roomId}/keys/request`, {}, token);
export async function uploadEncryptedFile(token, roomId, cipherBlob, encrypted) { const retried = true; const path = '/upload';
  const form = new FormData();
  form.append('file', cipherBlob, 'encrypted.bin');
  form.append('encrypted', JSON.stringify(encrypted));
  const res = await fetch(`${API_BASE}/rooms/${encodeURIComponent(roomId)}/messages/file`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const data = await res.json().catch(() => ({})); if (res.status === 401 && !retried && !path.startsWith('/auth/')) { try { const saved = JSON.parse(localStorage.getItem('chat-auth') || '{}'); const refreshToken = saved?.state?.refreshToken; if (refreshToken) { const rr = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', headers: getHeaders(), body: JSON.stringify({ refreshToken }) }); const rd = await rr.json().catch(() => ({})); if (rr.ok && rd.token) { saved.state = { ...saved.state, token: rd.token, refreshToken: rd.refreshToken, user: rd.user || saved.state.user }; localStorage.setItem('chat-auth', JSON.stringify(saved)); return request(path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${rd.token}` } }, true); } } } catch {} }
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

export const googleLogin = (credential) => post('/auth/google', { credential });
export const fetchAuthConfig = () => request('/auth/config');
export const editMessage = (token, messageId, encrypted) => request(`/messages/${encodeURIComponent(messageId)}`, { method: 'PATCH', headers: getHeaders(token), body: JSON.stringify({ encrypted }) });
export const deleteMessage = (token, messageId) => request(`/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE', headers: getHeaders(token) });

export const fetchTrendingStickers = (token) => request('/stickers/trending', { headers: getHeaders(token) });
export const searchStickers = (token, q) => request('/stickers/search?q=' + encodeURIComponent(q), { headers: getHeaders(token) });
