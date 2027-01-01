import { useState, useEffect } from 'react';
import { useAuthStore } from './store';
import Auth from './components/Auth';
import Sidebar from './components/Sidebar';
import ChatArea from './components/ChatArea';

export default function App() {
  const { user, token } = useAuthStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const handleResize = () => { if (window.innerWidth >= 768) setSidebarOpen(false); };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (!user || !token) return <Auth />;

  return (
    <div className="app">
      <button className="menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open sidebar">☰</button>
      <div className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      <Sidebar isOpen={sidebarOpen} onCloseSidebar={() => setSidebarOpen(false)} />
      <ChatArea />
    </div>
  );
}
