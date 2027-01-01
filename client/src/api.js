// VITE_API_URL is the API origin (also used for the socket connection),
// e.g. https://chat-api-jldy.onrender.com -- REST routes live under /api.
// Accept a value that already ends in /api too, so either form works.
const rawApiUrl = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const API_BASE = !rawApiUrl
  ? '/api'
  : rawApiUrl.endsWith('/api')
    ? rawApiUrl
    : rawApiUrl + '/api';

const getHeaders = (token) => ({
  'Content-Type': 'application/json',
  ...(token && { Authorization: `Bearer ${token}` })
});

export async function register(username, password) {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return res.json();
}

export async function login(username, password) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return res.json();
}

export async function fetchRooms(token) {
  const res = await fetch(`${API_BASE}/rooms`, {
    headers: getHeaders(token)
  });
  return res.json();
}

export async function createRoom(token, name, description) {
  const res = await fetch(`${API_BASE}/rooms`, {
    method: 'POST',
    headers: getHeaders(token),
    body: JSON.stringify({ name, description })
  });
  return res.json();
}

export async function fetchMessages(token, roomId) {
  const res = await fetch(`${API_BASE}/rooms/${roomId}/messages`, {
    headers: getHeaders(token)
  });
  return res.json();
}
