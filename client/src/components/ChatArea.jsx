import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useChatStore, useAuthStore } from '../store';
import { fetchMessages } from '../api';
import Message from './Message';
import TypingIndicator from './TypingIndicator';

export default function ChatArea() {
  const { token, user } = useAuthStore();
  const { currentRoom, messages, setMessages, addMessage, typingUsers, setTyping, setCurrentRoom } = useChatStore();
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const messagesEndRef = useRef(null);
  const typingTimeoutRef = useRef(null);

  // Use environment variable for socket connection in production
  const SOCKET_URL = import.meta.env.VITE_API_URL || window.location.origin;

  useEffect(() => {
    if (!token || !user) return;

    const newSocket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      // For Render deployment, websocket needs proper upgrade headers
      upgrade: true
    });

    newSocket.on('connect', () => {
      console.log('Socket connected');
      setConnected(true);
      if (currentRoom) newSocket.emit('join-room', currentRoom._id);
    });

    newSocket.on('disconnect', (reason) => {
      console.log('Socket disconnected:', reason);
      setConnected(false);
    });

    newSocket.on('connect_error', (err) => {
      console.error('Socket connection error:', err.message);
      setConnected(false);
    });

    newSocket.on('room-messages', (msgs) => setMessages(msgs));

    newSocket.on('new-message', (msg) => addMessage(msg));

    newSocket.on('user-joined', (data) => {
      addMessage({
        _id: Date.now().toString(),
        type: 'system',
        content: `${data.username} joined the room`,
        createdAt: new Date().toISOString()
      });
    });

    newSocket.on('user-left', (data) => {
      addMessage({
        _id: Date.now().toString(),
        type: 'system',
        content: `${data.username} left the room`,
        createdAt: new Date().toISOString()
      });
    });

    newSocket.on('user-typing', ({ userId, username, isTyping }) => {
      if (userId !== user.id) setTyping(userId, username, isTyping);
    });

    setSocket(newSocket);

    return () => {
      newSocket.close();
    };
  }, [token, user, currentRoom, setMessages, addMessage, setTyping, SOCKET_URL]);

  useEffect(() => {
    if (socket && currentRoom) {
      socket.emit('join-room', currentRoom._id);
    }
  }, [socket, currentRoom]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => { scrollToBottom(); }, [messages]);

  const handleSend = (e) => {
    e.preventDefault();
    const form = e.target;
    const input = form.elements.message;
    const content = input.value.trim();
    if (!content || !socket || !currentRoom) return;

    socket.emit('send-message', { content });
    input.value = '';
    input.style.height = 'auto';
  };

  const handleTyping = (e) => {
    if (!socket || !currentRoom) return;
    socket.emit('typing', true);
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => socket.emit('typing', false), 1000);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  };

  if (!currentRoom) {
    return (
      <div className="chat-area empty-state">
        <div className="empty-state-icon">💬</div>
        <h3 className="empty-state-title">Select a room</h3>
        <p>Choose a room from the sidebar or create a new one</p>
      </div>
    );
  }

  return (
    <div className="chat-area" role="main">
      <header className="chat-header">
        <div className="chat-header-info">
          <div className="chat-avatar" style={{background: `hsl(${(currentRoom._id.split('').reduce((a,c)=>a+c.charCodeAt(0),0)%360)}, 70%, 50%)`}}>
            {currentRoom.name.slice(0,2).toUpperCase()}
          </div>
          <div>
            <div className="chat-title">{currentRoom.name}</div>
            {currentRoom.description && <div className="chat-subtitle">{currentRoom.description}</div>}
          </div>
        </div>
        <div className="chat-actions">
          <span className={`icon-btn ${connected ? '' : 'disconnected'}`} title={connected ? 'Connected' : 'Disconnected'}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {connected ? <circle cx="12" cy="12" r="10" stroke="currentColor" fill="currentColor"/> : <circle cx="12" cy="12" r="10"/>}
            </svg>
          </span>
        </div>
      </header>

      <div className="messages-area" role="log" aria-live="polite" aria-label="Messages">
        {messages.map((msg) => (
          <Message key={msg._id} message={msg} currentUserId={user.id} />
        ))}
        <TypingIndicator typingUsers={typingUsers} />
        <div ref={messagesEndRef} />
      </div>

      <form className="message-input-area" onSubmit={handleSend}>
        <div className="message-form">
          <div className="message-input-wrapper">
            <textarea
              name="message"
              className="message-input"
              placeholder="Type a message... (Enter to send, Shift+Enter for new line)"
              onInput={handleTyping}
              onKeyDown={handleKeyDown}
              rows={1}
              aria-label="Message input"
            />
          </div>
          <button type="submit" className="send-btn" aria-label="Send message">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
        </div>
      </form>
    </div>
  );
}