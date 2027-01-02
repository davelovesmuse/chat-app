import { useEffect, useState } from 'react';
import { fetchAttachmentBlob } from '../api.js';
import { useAuthStore } from '../store.js';
import { formatDistanceToNow } from 'date-fns';

function fmtSize(n){ if(!n) return ''; const u=['B','KB','MB']; let i=0; while(n>=1024&&i<2){n/=1024;i++;} return `${n.toFixed(i?1:0)} ${u[i]}`; }
function Attachment({ attachment }) {
  const token = useAuthStore(s=>s.token); const [url,setUrl]=useState(''); const [err,setErr]=useState('');
  const isImage = attachment.kind==='image';
  useEffect(()=>{ if(!isImage||!token) return; let live=true; let obj=''; fetchAttachmentBlob(token,attachment.fileId).then(b=>{ if(!live) return; obj=URL.createObjectURL(b); setUrl(obj); }).catch(e=>live&&setErr(e.message)); return ()=>{live=false; if(obj) URL.revokeObjectURL(obj);}; },[token,attachment.fileId,isImage]);
  const download=async()=>{ try{ const b=await fetchAttachmentBlob(token,attachment.fileId,true); const u=URL.createObjectURL(b); const a=document.createElement('a'); a.href=u; a.download=attachment.filename||'file'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),4000); }catch(e){ setErr(e.message); } };
  return (<div className="attachment">
    {isImage && (url ? <button type="button" className="attachment-image-btn" onClick={()=>window.open(url,'_blank','noopener,noreferrer')} aria-label={`Open ${attachment.filename}`}><img className="attachment-image" src={url} alt={attachment.filename} loading="lazy" /></button> : <div className="attachment-loading">{err||'Loading photo…'}</div>)}
    <button type="button" className="attachment-file" onClick={download} aria-label={`Download ${attachment.filename}`}>
      <span className="attachment-icon" aria-hidden="true">{isImage?'🖼️':'📎'}</span>
      <span className="attachment-meta"><strong>{attachment.filename}</strong><small>{fmtSize(attachment.size)} · Download</small></span>
      <span aria-hidden="true">⬇</span>
    </button>{err && !isImage && <div className="attachment-error">{err}</div>}
  </div>);
}
export default function Message({ message, currentUserId }) {
  const isOwn = String(message.user?.id || message.sender?._id || message.sender || '') === String(currentUserId || '');
  const isSystem = message.type === 'system';

  if (isSystem) {
    return (
      <div className="message message-system" role="status" aria-live="polite">
        <div className="message-content">{message.content}</div>
      </div>
    );
  }

  const userColor = message.user?.color || '#58a6ff';
  const username = message.user?.username || message.sender?.username || message.senderName || 'Unknown';
  const time = message.createdAt ? formatDistanceToNow(new Date(message.createdAt), { addSuffix: true }) : '';

  return (
    <div className={`message ${isOwn ? 'own' : ''}`}>
      {!isOwn && (
        <div className="message-avatar" style={{background: userColor}}>
          {username.slice(0,1).toUpperCase()}
        </div>
      )}
      <div className="message-content">
        <div className="message-header">
          {!isOwn && <span className="message-username">{username}</span>}
          <time className="message-time" dateTime={message.createdAt}>{time}</time>
        </div>
        <div className="message-text">{message.attachment?.fileId && <Attachment attachment={message.attachment} />}{message.content ? <p>{message.content}</p> : null}</div>
      </div>
      {isOwn && (
        <div className="message-avatar" style={{background: userColor}}>
          {username.slice(0,1).toUpperCase()}
        </div>
      )}
    </div>
  );
}