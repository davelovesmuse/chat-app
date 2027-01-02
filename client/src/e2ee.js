// End-to-end encryption (WebCrypto).
// - Each device generates an ECDH P-256 identity key pair. The private key
//   never leaves this browser (IndexedDB); only the public key is uploaded.
// - Each room has a random AES-GCM-256 key. It is wrapped separately for
//   every member (ECDH-derived wrapping key) and only wrapped copies are
//   stored on the server, so the server only ever sees ciphertext.
// - Optional passphrase-encrypted backup of room keys (server stores only
//   the encrypted blob); otherwise a new device needs an online member.
import { uploadPublicKey, fetchRoomKeys, postWrappedKeys, requestRoomKey, saveKeyBackup, fetchKeyBackup } from './api';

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

async function deriveBackupKey(passphrase, salt) { const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey','deriveBits']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); } export async function backupRoomKeys(token, user, passphrase) { if (!passphrase || passphrase.length < 8) throw new Error('Use a backup passphrase of at least 8 characters.'); const userId = idOf(user); const db = await idb(); const entries = await new Promise((resolve, reject) => { const store = db.transaction('keys').objectStore('keys'); const keysReq = store.getAllKeys(); const valsReq = store.getAll(); keysReq.onerror = () => reject(keysReq.error); valsReq.onerror = () => reject(valsReq.error); valsReq.onsuccess = () => resolve(keysReq.result.map((k, i) => [String(k), valsReq.result[i]])); }); const rooms = []; for (const [name, value] of entries) { if (!name.startsWith(`room:${userId}:`) || !value?.key) continue; const raw = await crypto.subtle.exportKey('raw', value.key); rooms.push({ roomId: name.slice(`room:${userId}:`.length), keyId: value.keyId, raw: b64(raw) }); } if (!rooms.length) throw new Error('No room keys on this device yet. Open an encrypted room first.'); const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12)); const key = await deriveBackupKey(passphrase, salt); const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ v: 1, rooms }))); await saveKeyBackup(token, { v: 1, salt: b64(salt), iv: b64(iv), ciphertext: b64(ciphertext) }); return rooms.length; } export async function restoreRoomKeys(token, user, passphrase) { if (!passphrase) throw new Error('Enter your backup passphrase.'); const res = await fetchKeyBackup(token); const blob = res?.blob || res?.backup || res; if (!blob?.ciphertext) throw new Error('No key backup found for this account.'); const key = await deriveBackupKey(passphrase, unb64(blob.salt)); let payload; try { payload = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.ciphertext)))); } catch { throw new Error('Could not decrypt backup. Check the passphrase.'); } const userId = idOf(user); let count = 0; for (const room of payload.rooms || []) { const roomKey = await crypto.subtle.importKey('raw', unb64(room.raw), { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']); await idbSet(`room:${userId}:${room.roomId}`, { key: roomKey, keyId: room.keyId }); roomCache.set(`${userId}:${room.roomId}`, { key: roomKey, keyId: room.keyId }); count += 1; } return count; } export async function ensureIdentity(token, user) {
  const userId = idOf(user);
  if (!identityCache.has(userId)) {
    identityCache.set(userId, (async () => {
      let identity = await idbGet(`identity:${userId}`); if(identity&&!verifyPrivateKeyRecord(identity)){console.warn('Stored E2EE private key failed non-extractable verification; generating a new identity');identity=null;}
      if (!identity) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
        const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
        identity = { privateKey: pair.privateKey, publicJwk };
        await idbSet(`identity:${userId}`, identity);
      }
      identity.fingerprint = await fingerprintOf(identity.publicJwk);
      // Only the public key is sent to the server.
      await uploadPublicKey(token, { kty: 'EC', crv: 'P-256', x: identity.publicJwk.x, y: identity.publicJwk.y });
      identity.userId=userId; return identity;
    })());
  }
  return identityCache.get(userId);
}


export const randomIv=()=>crypto.getRandomValues(new Uint8Array(12));
export const aadBytes=(...parts)=>new TextEncoder().encode(parts.map(x=>String(x??'')).join('|'));
export async function safetyNumberFor(publicKey){const h=new Uint8Array(await crypto.subtle.digest('SHA-256',aadBytes('safety-number-v1',publicKey?.x||'',publicKey?.y||'')));const g=[];for(let i=0;i<12;i++){const n=(h[i*2]<<8|h[i*2+1])%100000;g.push(String(n).padStart(5,'0'));}return g.join(' ');}
export async function safetyNumber(a,b){const x=await safetyNumberFor(a),y=await safetyNumberFor(b);return [x,y].sort().join('  ');}
const SEEN='e2ee-seen-public-keys-v1';
export async function checkMemberKeyChanges(members,selfId){let seen={};try{seen=JSON.parse(localStorage.getItem(SEEN)||'{}')}catch{}const warnings=[];for(const m of members||[]){const id=idOf(m);if(!id||id===String(selfId)||!m.publicKey)continue;const fp=await fingerprintOf(m.publicKey);if(seen[id]&&seen[id]!==fp)warnings.push({userId:id,username:m.username||id,oldFingerprint:seen[id],newFingerprint:fp,safetyNumber:await safetyNumberFor(m.publicKey)});else if(!seen[id])seen[id]=fp;}try{localStorage.setItem(SEEN,JSON.stringify(seen))}catch{}return warnings;}
export function acknowledgeKeyChange(userId,fp){try{const seen=JSON.parse(localStorage.getItem(SEEN)||'{}');seen[userId]=fp;localStorage.setItem(SEEN,JSON.stringify(seen));}catch{}}
export function verifyPrivateKeyRecord(rec){return !!(rec&&rec.privateKey&&rec.privateKey.extractable===false&&rec.privateKey.type==='private'&&rec.privateKey.usages&&(rec.privateKey.usages.includes('deriveKey')||rec.privateKey.usages.includes('deriveBits')));}
async function hkdfWrapKey(identity,peerPublicKey,ctx){const pub=await crypto.subtle.importKey('jwk',{...peerPublicKey,key_ops:[]},{name:'ECDH',namedCurve:'P-256'},false,[]);let base;try{base=await crypto.subtle.deriveKey({name:'ECDH',public:pub},identity.privateKey,{name:'HKDF'},false,['deriveKey']);}catch{const bits=await crypto.subtle.deriveBits({name:'ECDH',public:pub},identity.privateKey,256);base=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveKey']);}const salt=await crypto.subtle.digest('SHA-256',aadBytes('chat-app-wrap-salt-v2',ctx.roomId,ctx.recipientId,ctx.senderId));return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt,info:aadBytes('chat-app room-key-wrap v2',ctx.roomId,ctx.recipientId,ctx.senderId,ctx.recipientFingerprint,ctx.senderFingerprint)},base,{name:'AES-GCM',length:256},false,['wrapKey','unwrapKey']);}

async function wrappingKey(privateKey, publicJwk) {
  const publicKey = await crypto.subtle.importKey('jwk', { ...publicJwk, key_ops: [] }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return crypto.subtle.deriveKey({ name: 'ECDH', public: publicKey }, privateKey, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function wrapRoomKeyFor(identity,key,member,roomId){const recipientId=idOf(member);const ctx={roomId:String(roomId),recipientId,senderId:String(identity.userId||''),recipientFingerprint:await fingerprintOf(member.publicKey),senderFingerprint:await fingerprintOf(identity.publicJwk)};const wk=await hkdfWrapKey(identity,member.publicKey,ctx);const iv=randomIv();const wrapped=await crypto.subtle.wrapKey('raw',key,wk,{name:'AES-GCM',iv,additionalData:aadBytes('room-key-wrap-v2',ctx.roomId,ctx.recipientId,ctx.senderId,ctx.recipientFingerprint,ctx.senderFingerprint)});return {userId:recipientId,v:2,wrappedBy:ctx.senderId,wrapperId:ctx.senderId,senderPublicKey:identity.publicJwk,wrapperPublicKey:identity.publicJwk,recipientFingerprint:ctx.recipientFingerprint,senderFingerprint:ctx.senderFingerprint,iv:b64(iv),wrappedKey:b64(wrapped),ciphertext:b64(wrapped)};}

async function unwrapRoomKey(identity,wrapped,roomId,recipientId){if(wrapped&&wrapped.v===2){const ctx={roomId:String(roomId),recipientId:String(recipientId),senderId:String(wrapped.wrappedBy||''),recipientFingerprint:await fingerprintOf(identity.publicJwk),senderFingerprint:wrapped.senderFingerprint||await fingerprintOf(((wrapped.senderPublicKey||wrapped.wrapperPublicKey)||wrapped.wrapperPublicKey))};if(wrapped.recipientFingerprint&&wrapped.recipientFingerprint!==ctx.recipientFingerprint)throw new Error('Wrapped key recipient fingerprint mismatch');const wk=await hkdfWrapKey(identity,((wrapped.senderPublicKey||wrapped.wrapperPublicKey)||wrapped.wrapperPublicKey),ctx);return crypto.subtle.unwrapKey('raw',unb64(wrapped.ciphertext||wrapped.wrappedKey),wk,{name:'AES-GCM',iv:unb64(wrapped.iv),additionalData:aadBytes('room-key-wrap-v2',ctx.roomId,ctx.recipientId,ctx.senderId,ctx.recipientFingerprint,ctx.senderFingerprint)},{name:'AES-GCM',length:256},true,['encrypt','decrypt']);}const wk=await wrappingKey(identity,((wrapped.senderPublicKey||wrapped.wrapperPublicKey)||wrapped.wrapperPublicKey));return crypto.subtle.unwrapKey('raw',unb64(wrapped.ciphertext||wrapped.wrappedKey),wk,{name:'AES-GCM',iv:unb64(wrapped.iv)},{name:'AES-GCM',length:256},true,['encrypt','decrypt']);}

async function wrapForMissingMembers(token, userId, roomId, identity, entry, data) {
  const have = new Map((data.wrappedFor || []).map((w) => [String(w.userId), w.recipientFingerprint]));
  const missing = [];
  for (const member of data.members || []) {
    if (!member.publicKey || idOf(member) === userId) continue;
    if (have.get(idOf(member)) !== await fingerprintOf(member.publicKey)) missing.push(member);
  }
  if (!missing.length) return;
  const wrappedKeys = [];
  for (const member of missing) wrappedKeys.push(await wrapRoomKeyFor(identity, entry.key, member, roomId));
  await postWrappedKeys(token, roomId, entry.keyId, wrappedKeys).catch(() => {});
}

// Returns { status: 'ready', key, keyId } or { status: 'waiting' } when no
// member has wrapped the room key for this device yet.
export async function syncRoomKey(token, user, roomId, force = false) {
  const userId = idOf(user);
  const cacheKey = `${userId}:${roomId}`;
  const identity = await ensureIdentity(token, user);
  let entry = roomCache.get(cacheKey) || await idbGet(`room:${cacheKey}`); if (entry && !force) { roomCache.set(cacheKey, entry); return { status: 'ready', ...entry, keyWarnings:[], members:[] }; }
  const data = await fetchRoomKeys(token, roomId); const keyWarnings=await checkMemberKeyChanges(data.members||[],userId); if(data.keyRotationRequired && entry && data.keyId===entry.keyId){ try{ return await rotateRoomKey(token,user,roomId); }catch(e){ console.warn('Room key rotation failed',e); } } if(entry) await idbSet(`room:${cacheKey}:${entry.keyId}`,entry).catch(()=>{}); for(const old of data.myWrappedKeys||[]){try{if(old.keyId&&old.wrapped){const k=await unwrapRoomKey(identity,old.wrapped,roomId,userId);await idbSet(`room:${cacheKey}:${old.keyId}`,{key:k,keyId:old.keyId});}}catch{}}

  if (entry && data.keyId && entry.keyId !== data.keyId) entry = null; // stale local key
  if (entry) {
    roomCache.set(cacheKey, entry);
    await wrapForMissingMembers(token, userId, roomId, identity, entry, data);
    return { status: 'ready', ...entry, keyWarnings, members:data.members||[] };
  }

  if (data.myWrappedKey) {
    try {
      const key = await unwrapRoomKey(identity, data.myWrappedKey, roomId, userId);
      entry = { key, keyId: data.keyId };
      roomCache.set(cacheKey, entry);
      await idbSet(`room:${cacheKey}`, entry);
      await wrapForMissingMembers(token, userId, roomId, identity, entry, data);
      return { status: 'ready', ...entry, keyWarnings, members:data.members||[] };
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
    for (const member of members) wrappedKeys.push(await wrapRoomKeyFor(identity, key, member, roomId));
    try {
      await postWrappedKeys(token, roomId, keyId, wrappedKeys);
      entry = { key, keyId };
      roomCache.set(cacheKey, entry);
      await idbSet(`room:${cacheKey}`, entry);
      return { status: 'ready', ...entry, keyWarnings, members:data.members||[] };
    } catch {
      return syncRoomKey(token, user, roomId); // another member claimed first
    }
  }

  const now = Date.now();
  if (now - (lastRequest.get(cacheKey) || 0) > 2500) {
    lastRequest.set(cacheKey, now);
    requestRoomKey(token, roomId).catch(() => {});
  }
  return { status: 'waiting', creatorOnline: !!data.creatorOnline, holderOnline: !!data.holderOnline, onlineMemberIds: data.onlineMemberIds || [], message: data.holderOnline ? 'A key holder is online — rewrap requested just now, retrying every few seconds…' : data.creatorOnline ? 'The room creator is online — key requested just now, retrying every few seconds…' : 'No key holder is online right now. Your request is saved and will complete automatically as soon as the creator or a key holder opens the app; retrying every few seconds…' };
}

async function encryptPayload(entry,roomId,payload,senderId=''){const iv=randomIv();const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aadBytes('message-v2',roomId,senderId,entry.keyId)},entry.key,enc.encode(JSON.stringify({v:2,senderId,...payload})));return {v:2,alg:'AES-GCM',keyId:entry.keyId,iv:b64(iv),ciphertext:b64(ciphertext)};}

export async function encryptTextMessage(token,user,roomId,content,attachment=null,fileIv=null){const entry=await syncRoomKey(token,user,roomId);if(entry.status!=='ready')throw new Error(entry.message||'E2EE key not available');const senderId=idOf(user);const iv=randomIv();const payload={v:2,content,attachment,fileIv,senderId};const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aadBytes('message-v2',roomId,senderId,entry.keyId)},entry.key,new TextEncoder().encode(JSON.stringify(payload)));return {encrypted:{v:2,keyId:entry.keyId,iv:b64(iv),ciphertext:b64(cipher)},keyWarnings:entry.keyWarnings||[],members:entry.members||[]};}

// Encrypts file bytes in 1 MiB AES-GCM chunks (format 2) so large files are never held whole in memory; each chunk uses a unique IV derived from fileIv and binds its index as additional data. Server stores ciphertext only.
const chunkIv=(baseIv,index)=>{ const iv=new Uint8Array(baseIv); const view=new DataView(iv.buffer); view.setUint32(8,(view.getUint32(8)^index)>>>0); return iv; }; export async function encryptFileMessage(token,user,roomId,file,caption){const entry=await syncRoomKey(token,user,roomId);if(entry.status!=='ready')throw new Error('E2EE key not available yet — waiting for a room member to share it. File not sent.');const senderId=idOf(user);const fileId=crypto.randomUUID();const chunkSize=1024*1024;const chunkCount=Math.max(1,Math.ceil(file.size/chunkSize));const parts=[];for(let index=0;index<chunkCount;index++){const offset=index*chunkSize;const isFinal=index===chunkCount-1;const iv=randomIv();const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aadBytes('file-chunk-v3',roomId,senderId,entry.keyId,fileId,index,chunkCount,isFinal?'final':'more')},entry.key,await file.slice(offset,offset+chunkSize).arrayBuffer());parts.push(iv,cipher);}const kind=file.type.startsWith('image/')?'image':file.type.startsWith('video/')?'video':file.type.startsWith('audio/')?'audio':'file';const envelope=await encryptPayload(entry,roomId,{content:caption||'',fileIv:null,attachment:{filename:String(file.name||'file').slice(0,255),mimeType:String(file.type||'application/octet-stream').slice(0,127),size:file.size,kind,fileFormat:3,chunkSize,chunkCount,fileId}},senderId);return {blob:new Blob(parts,{type:'application/octet-stream'}),envelope,keyWarnings:entry.keyWarnings||[]};}

// Transforms a stored message for display. Legacy plaintext messages (sent
// before E2EE) are shown as-is and marked e2ee:false.
export async function decryptMessage(token,user,message){const roomId=message.roomId||message.room;if(!message.encrypted)return {...message,roomId,e2ee:false,locked:false};try{const entry=await resolveRoomKey(token,user,roomId,message.encrypted.keyId);if(!entry)throw new Error('key unavailable');const senderId=idOf(message.sender)||message.senderId||'';const attempts=[];if(message.encrypted.v>=2)attempts.push(aadBytes('message-v2',roomId,senderId,entry.keyId));attempts.push(new TextEncoder().encode(`${roomId}:${entry.keyId}`));attempts.push(undefined);let plain,lastErr;for(const additionalData of attempts){try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(message.encrypted.iv),...(additionalData?{additionalData}:{})},entry.key,unb64(message.encrypted.ciphertext));break;}catch(e){lastErr=e;}}if(!plain)throw lastErr;const payload=JSON.parse(new TextDecoder().decode(plain));if(payload.v>=2&&payload.senderId&&senderId&&String(payload.senderId)!==String(senderId))throw new Error('sender mismatch');return {...message,roomId,e2ee:true,locked:false,content:payload.content||'',fileIv:payload.fileIv||null,attachment:payload.attachment&&message.attachment?{...message.attachment,...payload.attachment,encrypted:true}:null};}catch{return {...message,roomId,e2ee:true,locked:true,content:'🔒 Encrypted message — could not be decrypted on this device.',attachment:null};}}

export async function decryptAttachment(token,user,message,cipherBlob){const roomId=message.roomId||message.room;const a=message.attachment;if(!a)throw new Error('No attachment');if(!a.encrypted)return cipherBlob;const entry=await resolveRoomKey(token,user,roomId,message.encrypted?.keyId);if(!entry)throw new Error('Room key unavailable');const senderId=idOf(message.sender)||message.senderId||'';const chunkSize=a.chunkSize||1024*1024;const buf=await cipherBlob.arrayBuffer();const parts=[];
if(a.fileFormat===3){const count=a.chunkCount;if(!a.fileId||!Number.isInteger(count)||count<1||count>100000)throw new Error('Invalid chunk metadata');const expectedPlain=a.size;if(count!==Math.max(1,Math.ceil(expectedPlain/chunkSize)))throw new Error('Chunk count mismatch');let offset=0,total=0;for(let index=0;index<count;index++){const isFinal=index===count-1;const plainLen=isFinal?(expectedPlain-(count-1)*chunkSize):chunkSize;if(plainLen<0||plainLen>chunkSize)throw new Error('Chunk size mismatch');const recLen=12+plainLen+16;if(offset+recLen>buf.byteLength)throw new Error('Truncated encrypted file');const iv=new Uint8Array(buf,offset,12);const cipher=buf.slice(offset+12,offset+recLen);const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aadBytes('file-chunk-v3',roomId,senderId,entry.keyId,a.fileId,index,count,isFinal?'final':'more')},entry.key,cipher);if(plain.byteLength!==plainLen)throw new Error('Chunk length mismatch');parts.push(plain);total+=plain.byteLength;offset+=recLen;}if(offset!==buf.byteLength||total!==expectedPlain)throw new Error('Encrypted file length mismatch');return new Blob(parts,{type:a.mimeType||'application/octet-stream'});}
// Legacy format 2/1: derived IVs / index AAD, kept for decrypt only.
const fileIv=unb64(message.fileIv);const count=Math.max(1,Math.ceil(a.size/chunkSize));let offset=0;for(let index=0;index<count;index++){const plainLen=Math.min(chunkSize,a.size-index*chunkSize);const recLen=Math.max(0,plainLen)+16;const cipher=buf.slice(offset,offset+recLen);offset+=recLen;try{parts.push(await crypto.subtle.decrypt({name:'AES-GCM',iv:chunkIv(fileIv,index),additionalData:enc.encode(String(index))},entry.key,cipher));}catch{parts.push(await crypto.subtle.decrypt({name:'AES-GCM',iv:chunkIv(fileIv,index)},entry.key,cipher));}}return new Blob(parts,{type:a.mimeType||'application/octet-stream'});}

export async function rotateRoomKey(token,user,roomId){const userId=idOf(user);const cacheKey=`${userId}:${roomId}`;const identity=await ensureIdentity(token,user);const data=await fetchRoomKeys(token,roomId);const keyWarnings=await checkMemberKeyChanges(data.members||[],userId); if(data.keyRotationRequired && entry && data.keyId===entry.keyId){ try{ return await rotateRoomKey(token,user,roomId); }catch(e){ console.warn('Room key rotation failed',e); } }let old=roomCache.get(cacheKey)||await idbGet(`room:${cacheKey}`);if(old)await idbSet(`room:${cacheKey}:${old.keyId}`,old).catch(()=>{});const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt','decrypt']);const keyId=crypto.randomUUID();let members=(data.members||[]).filter(m=>m.publicKey);if(!members.some(m=>idOf(m)===userId))members.push({_id:userId,publicKey:identity.publicJwk});const wrappedKeys=[];for(const m of members)wrappedKeys.push(await wrapRoomKeyFor(identity,key,m,roomId));await postWrappedKeys(token,roomId,keyId,wrappedKeys,{rotate:true,baseKeyId:data.keyId||old?.keyId||null});const entry={key,keyId};roomCache.set(cacheKey,entry);await idbSet(`room:${cacheKey}`,entry);await idbSet(`room:${cacheKey}:${keyId}`,entry);return {status:'ready',...entry,keyWarnings,members};}
export async function resolveRoomKey(token,user,roomId,keyId){const userId=idOf(user);const cacheKey=`${userId}:${roomId}`;let cur=roomCache.get(cacheKey)||await idbGet(`room:${cacheKey}`);if(cur&&(!keyId||cur.keyId===keyId))return cur;if(keyId){const old=await idbGet(`room:${cacheKey}:${keyId}`);if(old)return old;}const synced=await syncRoomKey(token,user,roomId,true);if(synced.status!=='ready')return null;if(!keyId||synced.keyId===keyId)return synced;const old=await idbGet(`room:${cacheKey}:${keyId}`);return old||null;}

export const __test={wrapRoomKeyFor,unwrapRoomKey,hkdfWrapKey,chunkIv};
