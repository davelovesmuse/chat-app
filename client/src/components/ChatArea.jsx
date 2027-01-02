import { uploadEncryptedFile, editMessage, deleteMessage } from '../api.js';
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useChatStore, useAuthStore } from '../store';
import Message from './Message'; import KlipyStickerPicker from './KlipyStickerPicker.jsx';
import TypingIndicator from './TypingIndicator'; import { syncRoomKey, encryptTextMessage, encryptFileMessage, decryptMessage, fingerprintOf, safetyNumberFor, acknowledgeKeyChange, rotateRoomKey } from '../e2ee';

// Built-in Unicode sticker pack. TikTok publishes no official public
// sticker API/embed for third-party chat (its developer products cover
// Login, Share/Content Posting, Display/Embed videos, Research, etc.),
// so no TikTok sync/scraping/login is attempted.
const STICKERS = ['😂','🤣','😍','🥰','😘','😎','🤩','🥳','😭','😱','🤯','🥺','😴','🤔','🙄','😏','🔥','💯','❤️','💖','💔','👍','👎','👏','🙏','💪','👀','🎉','✨','🌟','🍕','☕','🐱','🐶','🦁','🌈','⚽','🎵','🚀','💡'];
const EMOJIS = ['😀','😁','😂','🤣','😊','😍','😘','😎','🤩','🥳','😢','😭','😡','🥺','😴','🤔','🙂','🙃','😉','😌','❤️','🧡','💛','💚','💙','💜','🖤','🤍','👍','👎','👏','🙌','🙏','🤝','✌️','🤞','🔥','✨','🎉','🎁','🌸','🌈','⭐','☀️','🌙','🍎','🍕','🍔','☕','⚽'];
const RECENT_KEY = 'chat-recent-stickers';
function loadRecent() { try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 24) : []; } catch { return []; } }

function StickerPicker({ tab, setTab, recent, onSticker, onEmoji, onClose }) {
  const items = tab === 'recent' ? recent : tab === 'emoji' ? EMOJIS : STICKERS;
  return (
    <div className="sticker-picker" role="dialog" aria-label="Emoji and sticker picker">
      <div className="sticker-picker-head">
        <div className="sticker-tabs" role="tablist" aria-label="Picker categories">
          {[['stickers','Stickers'],['emoji','Emoji'],['recent','Recent']].map(([id,label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab===id} className={tab===id?'active':''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <button type="button" className="sticker-close" aria-label="Close sticker picker" onClick={onClose}>✕</button>
      </div>
      <p className="sticker-hint">{tab==='emoji' ? 'Tap an emoji to add it to your message.' : 'Tap a sticker to send it.'}</p>
      {items.length ? (
        <div className="sticker-grid">
          {items.map((item, i) => (
            <button key={`${item}-${i}`} type="button" className="sticker-item" aria-label={`${tab==='emoji'?'Insert':'Send'} ${item}`} onClick={() => (tab==='emoji' ? onEmoji(item) : onSticker(item))}>{item}</button>
          ))}
        </div>
      ) : <p className="sticker-empty">No recent stickers yet. Send one and it will appear here.</p>}
    </div>
  );
}

/* Type/magic validation runs on the plaintext before E2EE; the server only ever sees ciphertext. Reads only the first 8 KiB, whatever the file size. */ const validateFileSelection=async(file)=>{ const ext=(file.name.split('.').pop()||'').toLowerCase(); const allowed=new Set(['png','jpg','jpeg','gif','webp','pdf','txt','md','csv','doc','docx','xls','xlsx','ppt','pptx','zip','mp3','wav','mp4','webm']); if(!allowed.has(ext)) return 'That file type is not supported.'; const b=new Uint8Array(await file.slice(0,8192).arrayBuffer()); if(!b.length) return 'That file is empty.'; const starts=(...bytes)=>bytes.every((v,i)=>b[i]===v); const ascii=(s,off=0)=>[...s].every((c,i)=>b[off+i]===c.charCodeAt(0)); let ok=false; switch(ext){ case 'png': ok=starts(0x89,0x50,0x4e,0x47); break; case 'jpg': case 'jpeg': ok=starts(0xff,0xd8,0xff); break; case 'gif': ok=ascii('GIF8'); break; case 'webp': ok=ascii('RIFF')&&ascii('WEBP',8); break; case 'pdf': ok=ascii('%PDF'); break; case 'zip': case 'docx': case 'xlsx': case 'pptx': ok=starts(0x50,0x4b,0x03,0x04)||starts(0x50,0x4b,0x05,0x06)||starts(0x50,0x4b,0x07,0x08); break; case 'doc': case 'xls': case 'ppt': ok=starts(0xd0,0xcf,0x11,0xe0); break; case 'mp3': ok=ascii('ID3')||starts(0xff,0xfb)||starts(0xff,0xf3)||starts(0xff,0xf2); break; case 'wav': ok=ascii('RIFF')&&ascii('WAVE',8); break; case 'mp4': ok=ascii('ftyp',4); break; case 'webm': ok=starts(0x1a,0x45,0xdf,0xa3); break; case 'txt': case 'md': case 'csv': ok=!b.includes(0); break; default: ok=false; } return ok?null:'File content does not match its type.'; }; export default function ChatArea() {
  const { token, user } = useAuthStore();
  const { currentRoom, messages, setMessages, addMessage, typingUsers, setTyping } = useChatStore();
  const [socket, setSocket] = useState(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');   const [e2eeStatus, setE2eeStatus] = useState('waiting'); const [keyWarnings,setKeyWarnings]=useState([]); const [roomMembers,setRoomMembers]=useState([]); const [showSafety,setShowSafety]=useState(false); const [safetyRows,setSafetyRows]=useState([]);
  useEffect(()=>{ if(!showSafety) return; let live=true; (async()=>{ const rows=[]; for(const m of roomMembers){ if(!m.publicKey) continue; rows.push({id:m._id||m.id,username:m.username||m._id,fingerprint:await fingerprintOf(m.publicKey),safety:await safetyNumberFor(m.publicKey)}); } if(live) setSafetyRows(rows); })(); return ()=>{live=false}; },[showSafety,roomMembers]);
  const removeMember=async(m)=>{ if(!window.confirm(`Remove ${m.username||'member'}? The room key will be rotated.`)) return; const r=await fetch(`${API_URL}/api/rooms/${currentRoom._id}/members/${m._id||m.id}`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`}}); if(!r.ok){alert('Could not remove member');return;} await rotateRoomKey(token,user,currentRoom._id); const st=await syncRoomKey(token,user,currentRoom._id,true); setE2eeStatus(st.status); if(st.members) setRoomMembers(st.members); };

  const [connected, setConnected] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [pickerTab, setPickerTab] = useState('stickers');
  const [recent, setRecent] = useState(loadRecent);
  const fileInputRef = useRef(null);
  const messageRef = useRef(null);
  const messagesEndRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const SOCKET_URL = import.meta.env.VITE_API_URL || window.location.origin;

  useEffect(() => {
    if (!token || !user) return;
    const newSocket = io(SOCKET_URL, { auth: { token }, transports: ['websocket','polling'], upgrade: true });
    newSocket.on('connect', () => { setConnected(true); if (currentRoom) newSocket.emit('join-room', currentRoom._id); });
    newSocket.on('message-edited', async (m) => { try { useChatStore.getState().updateMessage(await decryptMessage(token, user, String(m.room), m)); } catch { useChatStore.getState().updateMessage(m); } });
    newSocket.on('message-deleted', ({ messageId }) => { useChatStore.getState().removeMessage(messageId); });
    newSocket.on('room-deleted', (payload) => { if (payload && payload.roomId) useChatStore.getState().removeRoom(payload.roomId); }); newSocket.on('disconnect', () => setConnected(false)); newSocket.on('user-left', (payload) => { try { const state = useChatStore.getState(); if (state?.setTyping) state.setTyping((state.typingUsers || []).filter((u) => String(u?.id || u?._id || u) !== String(payload?.userId || payload?.user?.id || payload?.user?._id || ''))); } catch { setTyping([]); } });
    newSocket.on('connect_error', (err) => { console.error('Socket connection error:', err.message); setConnected(false); });
    newSocket.on('room-messages', async (msgs) => { const roomId = currentRoom?._id; if (roomId) { try { setE2eeStatus((await syncRoomKey(token, user, roomId, true)).status); } catch { setE2eeStatus('waiting'); } setMessages(await Promise.all((msgs || []).map((m) => decryptMessage(token, user, roomId, m)))); } });
    newSocket.on('new-message', async (msg) => addMessage(await decryptMessage(token, user, msg.room, msg)));
    newSocket.on('user-joined', (data) => addMessage({ _id: Date.now().toString(), type: 'system', content: `${data.username} joined the room`, createdAt: new Date().toISOString() }));
    newSocket.on('user-left', (data) => addMessage({ _id: Date.now().toString(), type: 'system', content: `${data.username} left the room`, createdAt: new Date().toISOString() }));
    newSocket.on('user-typing', ({ userId, username, isTyping }) => { if (userId !== user.id) setTyping(userId, username, isTyping); }); const onKeyEvent = async () => { const roomId = currentRoom?._id; if (!roomId) return; try { const st = await syncRoomKey(token, user, roomId, true); setE2eeStatus(st.status); if(st.keyWarnings) setKeyWarnings(st.keyWarnings); if(st.members?.length) setRoomMembers(st.members); if (st.status === 'ready') { const cur = useChatStore.getState().messages; setMessages(await Promise.all(cur.map((m) => m.locked ? decryptMessage(token, user, roomId, m) : m))); } } catch { setE2eeStatus('waiting'); } }; newSocket.on('room-keys-updated', onKeyEvent); newSocket.on('room-key-request', onKeyEvent);
    setSocket(newSocket);
    return () => newSocket.close();
  }, [token, user, currentRoom, setMessages, addMessage, setTyping, SOCKET_URL]);

  useEffect(() => { if (socket && currentRoom) socket.emit('join-room', currentRoom._id); }, [socket, currentRoom]); useEffect(() => { if (!currentRoom || !token || !user) return undefined; const roomId = currentRoom._id; const refresh = async () => { try { const st = await syncRoomKey(token, user, roomId, true); setE2eeStatus(st.status); if(st.keyWarnings) setKeyWarnings(st.keyWarnings); if(st.members?.length) setRoomMembers(st.members); if (st.status === 'ready') { const cur = useChatStore.getState().messages; if (cur.some((m) => m.locked)) setMessages(await Promise.all(cur.map((m) => m.locked ? decryptMessage(token, user, roomId, m) : m))); } } catch { setE2eeStatus('waiting'); } }; refresh(); const timer = setInterval(refresh, 20000); return () => clearInterval(timer); }, [currentRoom?._id, token, user?.id]);
  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);
  useEffect(() => { setShowStickers(false); }, [currentRoom]);

  const remember = (item) => setRecent((prev) => {
    const next = [item, ...prev.filter((x) => x !== item)].slice(0, 24);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch {}
    return next;
  });

  const sendSticker = async (sticker) => {
    if (!socket || !currentRoom) return;
    try { socket.emit('send-message', { encrypted: await encryptTextMessage(token, user, currentRoom._id, sticker) }); } catch (err) { setUploadError(err.message); return; }
    remember(sticker);
    setShowStickers(false);
  };

  const insertEmoji = (emoji) => {
    const input = messageRef.current;
    if (input) { input.value += emoji; input.focus(); input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; }
    remember(emoji);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const input = messageRef.current;
    if (pendingFile) {
      const caption = input?.value?.trim() || '';
      setUploading(true); setUploadError('');
      try {
        const roomId = currentRoom.id || currentRoom._id; const { blob, envelope } = await encryptFileMessage(token, user, roomId, pendingFile, caption); const uploaded = await uploadEncryptedFile(token, roomId, blob, envelope); const msg = await decryptMessage(token, user, roomId, uploaded);
        addMessage(msg); setPendingFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        if (input) { input.value = ''; input.style.height = 'auto'; }
      } catch (err) { setUploadError(err.message); } finally { setUploading(false); }
      return;
    }
    const content = input?.value?.trim();
    if (!content || !socket || !currentRoom) return;
    try { socket.emit('send-message', { encrypted: await encryptTextMessage(token, user, currentRoom._id, content) }); } catch (err) { setUploadError(err.message); return; }
    input.value = ''; input.style.height = 'auto';
    setShowStickers(false);
  };

  const handleTyping = (e) => {
    const input = e.currentTarget;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    if (!socket || !currentRoom) return;
    socket.emit('typing', true);
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => socket.emit('typing', false), 1000);
  };

  const handleEditMessage = async (message, text) => { const encrypted = await encryptTextMessage(token, user, String(message.room || currentRoom._id), text); const updated = await editMessage(token, message._id, encrypted); useChatStore.getState().updateMessage({ ...updated, content: text, e2ee: true }); };
  const handleUnsendMessage = async (message) => { await deleteMessage(token, message._id); useChatStore.getState().removeMessage(message._id); };
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
    if (e.key === 'Escape') setShowStickers(false);
  };

  if (!currentRoom) {
    return (<div className="chat-area empty-state"><div className="empty-state-icon">💬</div><h3 className="empty-state-title">Select a room</h3><p>Choose a room from the sidebar or create a new one</p></div>);
  }

  return (
    <div className="chat-area" role="main">
      <header className="chat-header">
        <div className="chat-header-info">
          <div className="chat-avatar" style={{ background: `hsl(${(currentRoom._id.split('').reduce((a,c)=>a+c.charCodeAt(0),0)%360)}, 70%, 50%)` }}>{currentRoom.name.slice(0,2).toUpperCase()}</div>
          <div><div className="chat-title">{currentRoom.name} <button type="button" className={`e2ee-badge ${e2eeStatus}`} title="Verify safety numbers" onClick={()=>setShowSafety(v=>!v)}>{e2eeStatus==='ready'?'🔒 E2EE · Verify':e2eeStatus==='waiting'?'🔒 E2EE · waiting for key':'🔒 E2EE'}</button>{keyWarnings.length>0&&<div role="alert" style={{background:'#7f1d1d',color:'#fff',padding:'8px 12px',fontSize:13}}>⚠️ Security key changed for {keyWarnings.map(w=>w.username).join(', ')}. Verify their safety number out of band before trusting new messages. {keyWarnings.map(w=><button key={w.userId} type="button" onClick={()=>{acknowledgeKeyChange(w.userId,w.newFingerprint);setKeyWarnings(keyWarnings.filter(x=>x.userId!==w.userId));}}>I verified {w.username}</button>)}</div>}{showSafety&&<div style={{padding:'10px 14px',fontSize:13,borderBottom:'1px solid #333'}}><strong>Safety numbers</strong><div>Compare these with each member out of band. A changed number means their device key changed.</div>{safetyRows.length===0?<div>No member keys loaded yet.</div>:safetyRows.map(r=><div key={r.id} style={{marginTop:8}}><div>{r.username} {String(currentRoom.createdBy)===String(user.id)&&String(r.id)!==String(user.id)&&<button type="button" onClick={()=>removeMember(r)}>Remove &amp; rotate key</button>}</div><code style={{wordBreak:'break-all'}}>{r.safety}</code><div><code style={{wordBreak:'break-all',opacity:.75}}>{r.fingerprint}</code></div></div>)}</div>}</div>{currentRoom.description && <div className="chat-subtitle">{currentRoom.description}</div>}</div>
        </div>
        <div className="chat-actions"><span className={`icon-btn ${connected ? '' : 'disconnected'}`} title={connected ? 'Connected' : 'Disconnected'}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">{connected ? <circle cx="12" cy="12" r="10" fill="currentColor"/> : <circle cx="12" cy="12" r="10"/>}</svg></span></div>
      </header>

      <div className="messages-area" role="log" aria-live="polite" aria-label="Messages">
        {messages.map((msg) => <Message key={msg._id} message={msg} currentUserId={user.id} onEdit={handleEditMessage} onUnsend={handleUnsendMessage} />)}
        <TypingIndicator typingUsers={typingUsers} />
        <div ref={messagesEndRef} />
      </div>

      {pendingFile && <div className="pending-file"><span>{pendingFile.type.startsWith('image/')?'🖼️':'📎'} {pendingFile.name} ({(pendingFile.size/1024).toFixed(0)} KB)</span><button type="button" aria-label="Remove attachment" onClick={()=>{setPendingFile(null); if(fileInputRef.current) fileInputRef.current.value='';}}>✕</button></div>}
      {uploadError && <div className="upload-error" role="alert">{uploadError}</div>}

      <form className="message-input-area" onSubmit={handleSend}>
        {showStickers && <KlipyStickerPicker onPick={sendSticker} builtIn={<StickerPicker tab={pickerTab} setTab={setPickerTab} recent={recent} onSticker={sendSticker} onEmoji={insertEmoji} onClose={() => setShowStickers(false)} />} />}
        <div className="message-form">
          <div className="message-input-wrapper composer-pill">
            <input ref={fileInputRef} type="file" className="file-input-hidden" aria-label="Attach a photo or file" accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.mp3,.wav,.mp4,.webm" onChange={(e)=>{ const f=e.target.files?.[0]; setUploadError(''); if(!f){setPendingFile(null);return;} validateFileSelection(f).then(fileError=>{ if(fileError){setUploadError(fileError); e.target.value=''; return;} setPendingFile(f); }); }} />
            <button type="button" className="attach-btn composer-btn" aria-label="Attach photo or file" title="Attach photo or file (no size limit)" onClick={()=>fileInputRef.current?.click()}>📎</button>
            <button type="button" className="sticker-btn composer-btn" aria-label="Open emoji and sticker picker" aria-expanded={showStickers} title="Stickers and emoji" onClick={()=>setShowStickers((v)=>!v)}>😊</button>
            <textarea ref={messageRef} name="message" className="message-input" placeholder="Message…" onInput={handleTyping} onKeyDown={handleKeyDown} rows={1} aria-label="Message input" />
            <button type="submit" className="send-btn composer-btn" aria-label="Send message" disabled={uploading}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
