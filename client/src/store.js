import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const useAuthStore = create(
  persist(
    (set) => ({
      user: null,
      token: null,
      refreshToken: null,
      setAuth: (user, token, refreshToken = null) => set({ user, token, refreshToken }),
      logout: () => set({ user: null, token: null, refreshToken: null }),
    }),
    { name: 'chat-auth' }
  )
);

export const useChatStore = create((set, get) => ({
  rooms: [],
  currentRoom: null,
  messages: [],
  typingUsers: new Set(),
  onlineUsers: new Set(),
  setRooms: (rooms) => set({ rooms }),
  addRoom: (room) => set({ rooms: [room, ...get().rooms] }),
  setCurrentRoom: (room) => set({ currentRoom: room, messages: [], typingUsers: new Set() }),
  setMessages: (messages) => set({ messages }),
  addMessage: (message) => set({ messages: message?._id && get().messages.some(m => m._id === message._id) ? get().messages : [...get().messages.slice(-199), message] }),
  setTyping: (userId, username, isTyping) => {
    const typingUsers = new Set(get().typingUsers);
    if (isTyping) typingUsers.add(`${userId}:${username}`);
    else typingUsers.delete(`${userId}:${username}`);
    set({ typingUsers });
  },
  setOnlineUsers: (users) => set({ onlineUsers: new Set(users) }),
  addOnlineUser: (userId) => set({ onlineUsers: new Set([...get().onlineUsers, userId]) }),
  removeOnlineUser: (userId) => set({ onlineUsers: new Set([...get().onlineUsers].filter(u => u !== userId)) }),
}));
