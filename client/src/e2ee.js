// End-to-end encryption (WebCrypto).
// - Each device generates an ECDH P-256 identity key pair. The private key
//   never leaves this browser (IndexedDB); only the public key is uploaded.
// - Each room has a random AES-GCM-256 key. It is wrapped separately for
//   every member (ECDH-derived wrapping key) and only wrapped copies are
//   stored on the server, so the server only ever sees ciphertext.
// - There is no key backup: a new device needs an existing member who is
//   online to re-wrap the room key for its new identity key.
import { uploadPublicKey, fetchRoomKeys, postWrappedKeys, requestRoomKey } from './api';

const enc = new TextEncoder();
const dec = new TextDecoder();
const roomCache = new Map(); // `${userId}:${roomId}` -> { key, keyId }
const identityCache = new Map();
const lastRequest = new Map();

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const idOf = (u) => String(u?._id || u?.id || u);

export async function fingerprintOf(jwk) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`${jwk.x}.${jwk.y}`));
  return b64(digest).slice(0, 22);
}

// --- IndexedDB (stores CryptoKey objects directly) ---
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('chat-e2ee', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction('keys').objectStore('keys').get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function idbSet(key, value) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction('keys', 'readwrite').objectStore('keys').put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function ensureIdentity(token, user) {
  const userId = idOf(user);
  if (!identityCache.has(userId)) {
    identityCache.set(userId, (async () => {
      let identity = await idbGet(`identity:${userId}`);
      if (!identity) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
        const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
        identity = { privateKey: pair.privateKey, publicJwk };
        await idbSet(`identity:${userId}`, identity);
      }
      identity.fingerprint = await fingerprintOf(identity.publicJwk);
      // Only the public key is sent to the server.
      await uploadPublicKey(token, { kty: 'EC', crv: 'P-256', x: identity.publicJwk.x, y: identity.publicJwk.y });
      return identity;
    })());
  }
  return identityCache.get(userId);
}

async function wrappingKey(privateKey, publicJwk) {
  const publicKey = await crypto.subtle.importKey('jwk', { ...publicJwk, key_ops: [] }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return crypto.subtle.deriveKey({ name: 'ECDH', public: publicKey }, privateKey, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function wrapRoomKeyFor(identity, roomKey, member) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey('raw', roomKey, await wrappingKey(identity.privateKey, member.publicKey), { name: 'AES-GCM', iv });
  return { userId: idOf(member), wrappedKey: b64(wrapped), iv: b64(iv), recipientFingerprint: await fingerprintOf(member.publicKey) };
}

async function unwrapRoomKey(identity, record) {
  const key = await wrappingKey(identity.privateKey, record.wrapperPublicKey);
  return crypto.subtle.unwrapKey('raw', unb64(record.wrappedKey), key, { name: 'AES-GCM', iv: unb64(record.iv) }, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

async function wrapForMissingMembers(token, userId, roomId, identity, entry, data) {
  const have = new Map((data.wrappedFor || []).map((w) => [String(w.userId), w.recipientFingerprint]));
  const missing = [];
  for (const member of data.members || []) {
    if (!member.publicKey || idOf(member) === userId) continue;
    if (have.get(idOf(member)) !== await fingerprintOf(member.publicKey)) missing.push(member);
  }
  if (!missing.length) return;
  const wrappedKeys = [];
  for (const member of missing) wrappedKeys.push(await wrapRoomKeyFor(identity, entry.key, member));
  await postWrappedKeys(token, roomId, entry.keyId, wrappedKeys).catch(() => {});
}

// Returns { status: 'ready', key, keyId } or { status: 'waiting' } when no
// member has wrapped the room key for this device yet.
export async function syncRoomKey(token, user, roomId, force = false) {
  const userId = idOf(user);
  const cacheKey = `${userId}:${roomId}`;
  const identity = await ensureIdentity(token, user);
  let entry = roomCache.get(cacheKey) || await idbGet(`room:${cacheKey}`); if (entry && !force) { roomCache.set(cacheKey, entry); return { status: 'ready', ...entry }; }
  const data = await fetchRoomKeys(token, roomId);

  if (entry && data.keyId && entry.keyId !== data.keyId) entry = null; // stale local key
  if (entry) {
    roomCache.set(cacheKey, entry);
    await wrapForMissingMembers(token, userId, roomId, identity, entry, data);
    return { status: 'ready', ...entry };
  }

  if (data.myWrappedKey) {
    try {
      const key = await unwrapRoomKey(identity, data.myWrappedKey);
      entry = { key, keyId: data.keyId };
      roomCache.set(cacheKey, entry);
      await idbSet(`room:${cacheKey}`, entry);
      await wrapForMissingMembers(token, userId, roomId, identity, entry, data);
      return { status: 'ready', ...entry };
    } catch { /* wrapped for an older device identity: fall through to waiting */ }
  }

  if (!data.keyId) {
    // First member to enable E2EE in this room creates the room key and
    // claims it on the server (first claim wins, so members cannot diverge).
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const keyId = crypto.randomUUID();
    const members = (data.members || []).filter((m) => m.publicKey);
    if (!members.some((m) => idOf(m) === userId)) members.push({ _id: userId, publicKey: identity.publicJwk });
    const wrappedKeys = [];
    for (const member of members) wrappedKeys.push(await wrapRoomKeyFor(identity, key, member));
    try {
      await postWrappedKeys(token, roomId, keyId, wrappedKeys);
      entry = { key, keyId };
      roomCache.set(cacheKey, entry);
      await idbSet(`room:${cacheKey}`, entry);
      return { status: 'ready', ...entry };
    } catch {
      return syncRoomKey(token, user, roomId); // another member claimed first
    }
  }

  const now = Date.now();
  if (now - (lastRequest.get(cacheKey) || 0) > 30000) {
    lastRequest.set(cacheKey, now);
    requestRoomKey(token, roomId).catch(() => {});
  }
  return { status: 'waiting' };
}

async function encryptPayload(entry, roomId, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`${roomId}:${entry.keyId}`) },
    entry.key, enc.encode(JSON.stringify(payload)),
  );
  return { v: 1, alg: 'AES-GCM', keyId: entry.keyId, iv: b64(iv), ciphertext: b64(ciphertext) };
}

export async function encryptTextMessage(token, user, roomId, content) {
  const entry = await syncRoomKey(token, user, roomId);
  if (entry.status !== 'ready') throw new Error('E2EE key not available yet — waiting for a room member to share it. Message not sent.');
  return encryptPayload(entry, roomId, { content });
}

// Encrypts file bytes + caption/metadata. Server stores ciphertext only.
export async function encryptFileMessage(token, user, roomId, file, caption) {
  const entry = await syncRoomKey(token, user, roomId);
  if (entry.status !== 'ready') throw new Error('E2EE key not available yet — waiting for a room member to share it. File not sent.');
  const fileIv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: fileIv }, entry.key, await file.arrayBuffer());
  const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'file';
  const envelope = await encryptPayload(entry, roomId, {
    content: caption || '',
    fileIv: b64(fileIv),
    attachment: { filename: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, kind },
  });
  return { blob: new Blob([cipherBytes], { type: 'application/octet-stream' }), envelope };
}

// Transforms a stored message for display. Legacy plaintext messages (sent
// before E2EE) are shown as-is and marked e2ee:false.
export async function decryptMessage(token, user, roomId, message) {
  if (!message?.encrypted) return { ...message, roomId, e2ee: false };
  const entry = await syncRoomKey(token, user, roomId).catch(() => ({ status: 'waiting' }));
  if (entry.status !== 'ready' || entry.keyId !== message.encrypted.keyId) {
    return { ...message, roomId, e2ee: true, locked: true, content: '🔒 Encrypted message — waiting for a room member to share the key with this device.', attachment: null };
  }
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(message.encrypted.iv), additionalData: enc.encode(`${roomId}:${entry.keyId}`) },
      entry.key, unb64(message.encrypted.ciphertext),
    );
    const payload = JSON.parse(dec.decode(plain));
    return {
      ...message, roomId, e2ee: true, locked: false, content: payload.content || '', fileIv: payload.fileIv || null,
      attachment: payload.attachment && message.attachment ? { ...message.attachment, ...payload.attachment, encrypted: true } : null,
    };
  } catch {
    return { ...message, roomId, e2ee: true, locked: true, content: '🔒 Encrypted message — could not be decrypted on this device.', attachment: null };
  }
}

export async function decryptAttachment(token, user, message, cipherBlob) {
  const entry = await syncRoomKey(token, user, message.roomId);
  if (entry.status !== 'ready' || !message.fileIv) throw new Error('E2EE key not available');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(message.fileIv) }, entry.key, await cipherBlob.arrayBuffer());
  return new Blob([plain], { type: message.attachment?.mimeType || 'application/octet-stream' });
}
