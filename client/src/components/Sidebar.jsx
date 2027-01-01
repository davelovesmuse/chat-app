import { useState } from 'react';
import { useChatStore, useAuthStore } from '../store';
import { fetchRooms, createRoom } from '../api';
import { useEffect } from 'react';

export default function Sidebar({ socket, onCloseSidebar }) {
  const { rooms, currentRoom, setRooms, addRoom, setCurrentRoom } = useChatStore();
  const { token, user } = useAuthStore();
  const [showCreate, setShowCreate] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (token) loadRooms();
  }, [token]);

  const loadRooms = async () => {
    const data = await fetchRooms(token);
    if (!data.error) setRooms(data);
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    setCreating(true);
    const res = await createRoom(token, newRoomName.trim(), newRoomDesc.trim());
    if (!res.error) {
      addRoom(res);
      setCurrentRoom(res);
      setShowCreate(false);
      setNewRoomName('');
      setNewRoomDesc('');
      onCloseSidebar?.();
    }
    setCreating(false);
  };

  const getInitials = (name) => name.slice(0, 2).toUpperCase();
  const getRoomColor = (name) => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return '#' + ((hash & 0xffffff) + 0x1000000).toString(16).slice(1);
  };

  return (
    <aside className="sidebar" role="navigation" aria-label="Chat rooms">
      <div className="sidebar-header">
        <h2>Rooms</h2>
        <button className="menu-btn" onClick={onCloseSidebar} aria-label="Close sidebar">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <div className="sidebar-search">
        <input type="search" placeholder="Search rooms..." className="form-input" aria-label="Search rooms" />
      </div>

      <div className="room-list" role="list">
        {rooms.length === 0 ? (
          <div className="empty-state" style={{padding: '1rem', fontSize: '0.875rem'}}>
            No rooms yet. Create one!
          </div>
        ) : (
          rooms.map((room) => (
            <button
              key={room._id}
              className={`room-item ${currentRoom?._id === room._id ? 'active' : ''}`}
              onClick={() => { setCurrentRoom(room); onCloseSidebar?.(); }}
              role="listitem"
              aria-current={currentRoom?._id === room._id ? 'true' : 'false'}
            >
              <div className="room-avatar" style={{background: getRoomColor(room.name)}}>{getInitials(room.name)}</div>
              <div className="room-info">
                <div className="room-name">{room.name}</div>
                {room.description && <div className="room-desc">{room.description}</div>}
              </div>
            </button>
          ))
        )}
      </div>

      <div className="sidebar-footer">
        {showCreate ? (
          <form onSubmit={handleCreateRoom} style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
            <input
              type="text"
              className="form-input"
              placeholder="Room name"
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              required
              autoFocus
              aria-label="Room name"
            />
            <input
              type="text"
              className="form-input"
              placeholder="Description (optional)"
              value={newRoomDesc}
              onChange={(e) => setNewRoomDesc(e.target.value)}
              aria-label="Room description"
            />
            <div style={{display: 'flex', gap: '0.5rem'}}>
              <button type="submit" className="btn btn-primary" style={{flex: 1}} disabled={creating}>
                {creating ? 'Creating...' : 'Create'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <button className="create-room-btn" onClick={() => setShowCreate(true)} aria-label="Create new room">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Create Room
          </button>
        )}
      </div>
    </aside>
  );
}