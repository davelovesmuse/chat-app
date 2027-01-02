// VITE_API_URL is the API origin (also used for the socket connection),
// e.g. https://chat-api-jldy.onrender.com -- REST routes live under /api.
const rawApiUrl = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const API_BASE = !rawApiUrl ? '/api' : rawApiUrl.endsWith('/api') ? rawApiUrl : rawApiUrl + '/api';
const getHeaders = (token) => ({
  'Content-Type': 'application/json',
  ...(token && { Authorization: `Bearer ${token}` })
});
async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (Array.isArray(data)) return data;
  return { ...data, ok: res.ok, status: res.status };
}
const post = (path, body, token) => request(path, { method: 'POST', headers: getHeaders(token), body: JSON.stringify(body || {}) });

export const register = (username, email, password) => post('/auth/register', { username, email, password });
export const verifyOtp = (email, otp) => post('/auth/verify-otp', { email, otp });
export const resendOtp = (email) => post('/auth/resend-otp', { email });
export const login = (username, password) => post('/auth/login', { username, password });
export const fetchRooms = (token) => request('/rooms', { headers: getHeaders(token) });
export const createRoom = (token, name, description, password) => post('/rooms', { name, description, ...(password ? { password } : {}) }, token);
export const joinRoom = (token, roomId, password) => post(`/rooms/${roomId}/join`, password ? { password } : {}, token);
export const leaveRoom = (token, roomId) => post(`/rooms/${roomId}/leave`, {}, token);
export const fetchMessages = (token, roomId) => request(`/messages/${roomId}`, { headers: getHeaders(token) });
export async function uploadFile(token, roomId, file, content='') {
  const form = new FormData(); form.append('file', file); if (content) form.append('content', content);
  const res = await fetch(`${API_BASE}/api/rooms/${encodeURIComponent(roomId)}/messages/file`, { method:'POST', headers:{ Authorization:`Bearer ${token}` }, body:form });
  const data = await res.json().catch(()=>({})); if (!res.ok) throw new Error(data.error || 'Upload failed'); return data;
}
export async function fetchAttachmentBlob(token, fileId, download=false) {
  const res = await fetch(`${API_BASE}/api/files/${encodeURIComponent(fileId)}${download?'?download=1':''}`, { headers:{ Authorization:`Bearer ${token}` } });
  if (!res.ok) { const d=await res.json().catch(()=>({})); throw new Error(d.error||'Could not load file'); }
  return res.blob();
}
