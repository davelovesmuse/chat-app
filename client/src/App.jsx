import { useState, useEffect } from 'react';
import { useAuthStore } from './store';
import Auth from './components/Auth';
import Sidebar from './components/Sidebar';
import ChatArea from './components/ChatArea'; import { ensureIdentity, syncRoomKey } from './e2ee'; import { newSocket } from './api';

function AppFooter({ auth = false }) {
  return (
    <footer className={`app-footer${auth ? ' app-footer-auth' : ''}`}>
      © 2027 daveXcodiene. Made by daveXcodiene and his team.
    </footer>
  );
}

export default function App() {
  const { user, token } = useAuthStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const handleResize = () => { if (window.innerWidth >= 768) setSidebarOpen(false); };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);   useEffect(() => { if (user && token) ensureIdentity(token, user).catch(() => {}); }, [user?.id, token]); useEffect(() => { if (!user || !token) return undefined; const socket = newSocket(token); const onKey = (payload = {}) => { if (payload.roomId) syncRoomKey(token, user, payload.roomId, true).catch(() => {}); }; socket.on('room-key-request', onKey); socket.on('room-keys-updated', onKey); return () => socket.disconnect(); }, [user?.id, token]);

  if (!user || !token) {
    return (
      <>
        <Auth />
        <AppFooter auth />
      </>
    );
  }

  return (
    <div className={`app ${sidebarOpen ? 'inbox-open' : 'chat-open'}`}>
      <button className="menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open sidebar">☰</button>
      <div className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      <Sidebar isOpen={sidebarOpen} onCloseSidebar={() => setSidebarOpen(false)} />
      <ChatArea />
      <AppFooter />
      <nav className="bottom-nav" aria-label="Primary">
        <button type="button" className={sidebarOpen ? 'active' : ''} onClick={() => setSidebarOpen(true)} aria-label="Rooms inbox"><span aria-hidden="true">🏠</span><small>Rooms</small></button>
        <button type="button" className={!sidebarOpen ? 'active' : ''} onClick={() => setSidebarOpen(false)} aria-label="Current chat"><span aria-hidden="true">💬</span><small>Chat</small></button>
        <button type="button" onClick={() => setSidebarOpen(true)} aria-label="New room or profile"><span aria-hidden="true">➕</span><small>New</small></button>
      </nav>
    </div>
  );
}
