import { formatDistanceToNow } from 'date-fns';

export default function Message({ message, currentUserId }) {
  const isOwn = message.user?._id === currentUserId;
  const isSystem = message.type === 'system';

  if (isSystem) {
    return (
      <div className="message message-system" role="status" aria-live="polite">
        <div className="message-content">{message.content}</div>
      </div>
    );
  }

  const userColor = message.user?.color || '#58a6ff';
  const username = message.user?.username || 'Unknown';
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
        <div className="message-text">{message.content}</div>
      </div>
      {isOwn && (
        <div className="message-avatar" style={{background: userColor}}>
          {username.slice(0,1).toUpperCase()}
        </div>
      )}
    </div>
  );
}