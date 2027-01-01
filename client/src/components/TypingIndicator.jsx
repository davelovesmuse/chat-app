export default function TypingIndicator({ typingUsers }) {
  if (typingUsers.size === 0) return null;

  const users = Array.from(typingUsers).map(s => s.split(':')[1]);
  const text = users.length === 1
    ? `${users[0]} is typing...`
    : users.length === 2
      ? `${users[0]} and ${users[1]} are typing...`
      : `${users[0]}, ${users[1]} and ${users.length - 2} others are typing...`;

  return (
    <div className="typing-indicator" role="status" aria-live="polite" aria-atomic="true">
      <span className="typing-dots">
        <span></span><span></span><span></span>
      </span>
      <span style={{marginLeft: '0.5rem'}}>{text}</span>
    </div>
  );
}