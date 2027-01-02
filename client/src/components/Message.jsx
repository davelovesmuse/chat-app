import { useEffect, useState } from 'react';
import { fetchAttachmentBlob } from '../api.js';
import { useAuthStore } from '../store.js';
import { formatDistanceToNow } from 'date-fns'; import { decryptAttachment } from '../e2ee';

function fmtSize(n) { if (!n) return ''; const u = ['B','KB','MB']; let i = 0; while (n >= 1024 && i < 2) { n /= 1024; i++; } return `${n.toFixed(i ? 1 : 0)} ${u[i]}`; }
function Attachment({ message }) { const attachment = message.attachment;
  const token = useAuthStore((s) => s.token); const user = useAuthStore((s) => s.user); const [url, setUrl] = useState(''); const [err, setErr] = useState('');
  const isImage = attachment.kind === 'image';
  useEffect(() => { if (!isImage || !token) return; let live = true; let obj = ''; fetchAttachmentBlob(token, attachment.fileId).then(async (b) => { if (attachment.encrypted) b = await decryptAttachment(token, user, message, b); if (!live) return; obj = URL.createObjectURL(b); setUrl(obj); }).catch((e) => live && setErr(e.message)); return () => { live = false; if (obj) URL.revokeObjectURL(obj); }; }, [isImage, token, attachment.fileId]);
  const download = async () => { try { let b = await fetchAttachmentBlob(token, attachment.fileId, true); if (attachment.encrypted) b = await decryptAttachment(token, user, message, b); const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = attachment.filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); } catch (e) { setErr(e.message); } };
  return (<div className="attachment">
    {isImage && (url ? <button type="button" className="attachment-image-btn" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')} aria-label={`Open ${attachment.filename}`}><img className="attachment-image" src={url} alt={attachment.filename} /></button> : <span>Loading image…</span>)}
    <button type="button" className="attachment-file" onClick={download} aria-label={`Download ${attachment.filename}`}>
      <span className="attachment-icon" aria-hidden="true">{isImage ? '🖼️' : '📎'}</span>
      <span className="attachment-meta"><strong>{attachment.filename}</strong><small>{fmtSize(attachment.size)} · Download</small></span>
      <span aria-hidden="true">⬇</span>
    </button>{err && !isImage && <div className="attachment-error">{err}</div>}
  </div>);
}
// A sticker is sent as a normal message whose content is a single
// Unicode emoji, so existing history/socket handling keeps working.
function isStickerMessage(message) {
  if (message.attachment?.fileId || typeof message.content !== 'string') return false;
  const content = message.content.trim();
  return [...content].length <= 3 && /\p{Extended_Pictographic}/u.test(content) && !/[\p{L}\p{N}]/u.test(content);
}
export default function Message({ message, currentUserId }) {
  const isOwn = String(message.user?.id || message.sender?._id || message.sender || '') === String(currentUserId || '');
  const isSystem = message.type === 'system';
  if (isSystem) return (<div className="message message-system" role="status" aria-live="polite"><div className="message-content">{message.content}</div></div>);
  const userColor = message.user?.color || '#58a6ff';
  const username = message.user?.username || message.sender?.username || message.senderName || 'Unknown';
  const time = message.createdAt ? formatDistanceToNow(new Date(message.createdAt), { addSuffix: true }) : '';
  const sticker = isStickerMessage(message);
  return (
    <div className={`message ${isOwn ? 'own' : ''} ${sticker ? 'sticker-message-row' : ''}`}>
      {!isOwn && <div className="message-avatar" style={{ background: userColor }}>{username.slice(0, 1).toUpperCase()}</div>}
      <div className={`message-content ${sticker ? 'sticker-message' : ''}`}>
        <div className="message-header">{!isOwn && <span className="message-username">{username}</span>}{message.e2ee ? <span className="e2ee-lock" title="End-to-end encrypted">🔒</span> : <span className="e2ee-legacy" title="Sent before E2EE was enabled">not encrypted</span>}<time className="message-time" dateTime={message.createdAt}>{time}</time></div>
        <div className={`message-text ${sticker ? 'sticker-text' : ''}`}>{message.attachment?.fileId && <Attachment message={message} />}{message.content && <div>{message.content}</div>}</div>
      </div>
      {isOwn && <div className="message-avatar" style={{ background: userColor }}>{username.slice(0, 1).toUpperCase()}</div>}
    </div>
  );
}
