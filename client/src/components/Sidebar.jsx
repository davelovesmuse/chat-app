import { useEffect, useState } from 'react';
import { useChatStore, useAuthStore } from '../store';
import { fetchRooms, createRoom, joinRoom, leaveRoom, deleteRoom, logoutApi } from '../api'; import { backupRoomKeys, restoreRoomKeys } from '../e2ee';

export default function Sidebar({ isOpen, onCloseSidebar }) {
  const { rooms, currentRoom, setRooms, addRoom, setCurrentRoom, removeRoom } = useChatStore();
  const { token, user, refreshToken, logout } = useAuthStore(); const [backupPass, setBackupPass] = useState(''); const [backupMsg, setBackupMsg] = useState(''); const handleLogout = async () => { try { await logoutApi(token, refreshToken); } catch {} logout(); }; const handleBackup = async () => { setBackupMsg(''); try { const n = await backupRoomKeys(token, user, backupPass); setBackupPass(''); setBackupMsg(`Encrypted backup saved for ${n} room key(s). Keep the passphrase safe.`); } catch (err) { setBackupMsg(err.message || 'Backup failed'); } }; const handleRestore = async () => { setBackupMsg(''); try { const n = await restoreRoomKeys(token, user, backupPass); setBackupPass(''); setBackupMsg(`Restored ${n} room key(s) on this device.`); } catch (err) { setBackupMsg(err.message || 'Restore failed'); } };
  const [search, setSearch] = useState('');  const [showBackup, setShowBackup] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomPassword, setNewRoomPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [joinTarget, setJoinTarget] = useState(null);
  const [joinPassword, setJoinPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); const [deleteTarget, setDeleteTarget] = useState(null); const [deleteConfirm, setDeleteConfirm] = useState(''); const [deleting, setDeleting] = useState(false); const [deleteError, setDeleteError] = useState('');

  const loadRooms = async () => {
    const data = await fetchRooms(token);
    if (Array.isArray(data)) setRooms(data);
  };
  useEffect(() => { if (token) loadRooms(); }, [token]);

  const openRoom = (room) => { setCurrentRoom(room); setJoinTarget(null); setJoinPassword(''); setError(''); onCloseSidebar?.(); };

  const handleSelect = async (room) => {
    setError('');
    if (room.isMember) return openRoom(room);
    if (room.hasPassword) { setJoinTarget(room); setJoinPassword(''); return; }
    setBusy(true);
    const res = await joinRoom(token, room._id);
    setBusy(false);
    if (res.ok) { setRooms(rooms.map(r => r._id === res._id ? res : r)); openRoom(res); }
    else setError(res.error || 'Could not join room');
  };

  const handleJoin = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    const res = await joinRoom(token, joinTarget._id, joinPassword);
    setBusy(false);
    if (res.ok) { setRooms(rooms.map(r => r._id === res._id ? res : r)); openRoom(res); }
    else setError(res.error || 'Could not join room');
  };

  const handleLeave = async (room) => {
    setBusy(true);
    const res = await leaveRoom(token, room._id);
    setBusy(false);
    if (res.ok) {
      setRooms(rooms.map(r => r._id === res._id ? res : r));
      if (currentRoom?._id === room._id) setCurrentRoom(null);
    } else setError(res.error || 'Could not leave room');
  };

  const handleDeleteRoom = async (e) => { e.preventDefault(); if (!deleteTarget || deleteConfirm !== deleteTarget.name) return; setDeleting(true); setDeleteError(''); const res = await deleteRoom(token, deleteTarget._id, deleteConfirm); setDeleting(false); if (res.ok) { removeRoom(deleteTarget._id); setDeleteTarget(null); setDeleteConfirm(''); } else setDeleteError(res.error || 'Could not delete room'); }; const handleCreateRoom = async (e) => {
    e.preventDefault(); setError('');
    if (!newRoomName.trim()) return;
    setCreating(true);
    const res = await createRoom(token, newRoomName.trim(), newRoomDesc.trim(), newRoomPassword);
    setCreating(false);
    if (res.ok) {
      addRoom(res); setCurrentRoom(res); setShowCreate(false);
      setNewRoomName(''); setNewRoomDesc(''); setNewRoomPassword('');
      onCloseSidebar?.();
    } else setError(res.error || 'Could not create room');
  };

  const getInitials = (name) => (name || '?').slice(0, 2).toUpperCase();
  const getRoomColor = (name) => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return '#' + ((hash & 0xffffff) + 0x1000000).toString(16).slice(1);
  };
  const visibleRooms = rooms.filter(r => r.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <aside className={`sidebar ${isOpen ? 'open' : ''}`} role="navigation" aria-label="Chat rooms">
      <div className="sidebar-header">
        <h2>Rooms</h2>
        <button className="menu-btn sidebar-close" onClick={onCloseSidebar} aria-label="Close sidebar">✕</button>
      </div>
      <div className="sidebar-search">
        <input type="search" placeholder="Search rooms..." className="form-input" aria-label="Search rooms" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {error && <div className="sidebar-error" role="alert">{error}</div>}
      {deleteTarget && (<div className="modal-overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="Delete room"><div className="modal-header"><h3>Delete room?</h3><button type="button" className="modal-close" onClick={() => setDeleteTarget(null)} aria-label="Close">×</button></div><form onSubmit={handleDeleteRoom}><div className="modal-body"><p>This permanently deletes <strong>{deleteTarget.name}</strong>, all its messages and files for everyone. This cannot be undone.</p><div className="form-group"><label>Type the room name to confirm</label><input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder={deleteTarget.name} autoFocus /></div>{deleteError && <p className="error" role="alert">{deleteError}</p>}</div><div className="modal-footer"><button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button><button type="submit" className="btn btn-danger" disabled={deleting || deleteConfirm !== deleteTarget.name}>{deleting ? 'Deleting…' : 'Delete room permanently'}</button></div></form></div></div>)} {joinTarget && (
        <form className="join-room-form" onSubmit={handleJoin}>
          <p>🔒 <strong>{joinTarget.name}</strong> is password-protected.</p>
          <label htmlFor="room-password" className="form-label">Room password</label>
          <input id="room-password" type="password" className="form-input" value={joinPassword} onChange={(e) => setJoinPassword(e.target.value)} required autoFocus autoComplete="current-password" maxLength="72" />
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Joining…' : 'Join Room'}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setJoinTarget(null)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="room-list" role="list">
        {visibleRooms.length === 0 ? (
          <div className="empty-state">No rooms yet. Create one!</div>
        ) : visibleRooms.map((room) => (
          <div key={room._id} className={`room-item ${currentRoom?._id === room._id ? 'active' : ''}`} role="listitem">
            <button type="button" className="room-main" onClick={() => handleSelect(room)} disabled={busy} aria-current={currentRoom?._id === room._id ? 'true' : 'false'}>
              <span className="room-avatar" style={{ background: getRoomColor(room.name) }}>{getInitials(room.name)}</span>
              <span className="room-info">
                <span className="room-name">{room.hasPassword ? '🔒 ' : ''}{room.name}</span>
                {room.description && <span className="room-desc">{room.description}</span>}
              </span>
            </button>
            {room.isOwner && <button type="button" className="room-delete" onClick={(e) => { e.stopPropagation(); setDeleteTarget(room); setDeleteConfirm(''); setDeleteError(''); }} aria-label={'Delete ' + room.name}>Delete</button>} {room.isMember && <button type="button" className="room-leave" onClick={() => handleLeave(room)} disabled={busy} aria-label={`Leave ${room.name}`}>Leave</button>}
          </div>
        ))}
      </div>
      <div className="sidebar-footer">
        {showCreate ? (
          <form onSubmit={handleCreateRoom} className="create-room-form">
            <input type="text" className="form-input" placeholder="Room name" value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} required autoFocus maxLength="60" aria-label="Room name" />
            <input type="text" className="form-input" placeholder="Description (optional)" value={newRoomDesc} onChange={(e) => setNewRoomDesc(e.target.value)} maxLength="200" aria-label="Room description" />
            <input type="password" className="form-input" placeholder="Room password (optional)" value={newRoomPassword} onChange={(e) => setNewRoomPassword(e.target.value)} minLength="4" maxLength="72" autoComplete="new-password" aria-label="Room password (optional)" />
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={creating}>{creating ? 'Creating…' : 'Create'}</button>
              <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <button className="create-room-btn" onClick={() => setShowCreate(true)} aria-label="Create new room">+ Create Room</button>
        )}
        <div className="sidebar-user">
          <div className="user-card"><span className="user-avatar" aria-hidden="true">{(user?.username || '?').slice(0, 1).toUpperCase()}</span><span className="user-meta"><strong className="user-name">{user?.username}</strong><small>Signed in · E2EE on</small></span></div>
          <div className="key-backup"><button type="button" className="backup-toggle" aria-expanded={showBackup} onClick={() => setShowBackup((v) => !v)}><span>🔒 E2EE key backup</span><span aria-hidden="true">{showBackup ? '▾' : '▸'}</span></button>{showBackup && (<div className="backup-panel"><label className="form-label" htmlFor="backup-pass">Backup passphrase</label><input id="backup-pass" type="password" className="form-input" value={backupPass} onChange={(e) => setBackupPass(e.target.value)} autoComplete="off" placeholder="At least 8 characters" /><div className="backup-actions"><button type="button" className="btn btn-secondary btn-block" onClick={handleBackup}>Back up keys</button><button type="button" className="btn btn-secondary btn-block" onClick={handleRestore}>Restore keys</button></div>{backupMsg && <p className="form-hint">{backupMsg}</p>}<p className="form-hint">Backup is encrypted on this device; the server never sees your passphrase or keys.</p></div>)}</div><button type="button" className="btn btn-secondary btn-block logout-btn" onClick={handleLogout}>Log out</button>
        </div>
      </div>
    </aside>
  );
}
