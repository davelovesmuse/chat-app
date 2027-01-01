# Real-Time Chat App 💬

A full-stack real-time chat application built with the MERN stack and Socket.io.

## Features

- 🔐 **JWT Authentication** - Secure register/login with token persistence
- 🏠 **Room Management** - Create and join chat rooms
- 💬 **Real-time Messaging** - Instant message delivery via WebSockets
- ✍️ **Typing Indicators** - See when others are typing
- 👤 **User Presence** - Join/leave notifications
- 🎨 **Modern UI** - Dark/light mode, responsive design
- ♿ **Accessible** - Keyboard navigation, ARIA labels, focus management
- 📱 **Mobile Friendly** - Collapsible sidebar, touch optimized

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18, Vite, Zustand, Socket.io-client |
| Backend | Node.js, Express, Socket.io, Mongoose |
| Database | MongoDB |
| Auth | JWT, bcryptjs |
| Tunnel | Tailscale Funnel |

## Project Structure

```
chat-app/
├── server/
│   ├── index.js          # Express + Socket.io server
│   ├── package.json
│   └── .env
└── client/
    ├── src/
    │   ├── components/   # Auth, Sidebar, ChatArea, Message, TypingIndicator
    │   ├── store.js      # Zustand state management
    │   ├── api.js        # REST API helpers
    │   ├── App.jsx
    │   ├── main.jsx
    │   └── styles.css
    ├── package.json
    ├── vite.config.js
    └── index.html
```

## Getting Started

### Prerequisites
- Node.js 18+
- MongoDB (local or Docker)

### Local Development

1. **Start MongoDB:**
```bash
docker run -d --name mongodb -p 27017:27017 mongo:latest
```

2. **Start the server:**
```bash
cd server
npm install
npm run dev
# Runs on http://localhost:3001
```

3. **Start the client:**
```bash
cd client
npm install
npm run dev
# Runs on http://localhost:3002 (or next available port)
```

### Environment Variables

Create `server/.env`:
```env
MONGO_URI=mongodb://localhost:27017/chatapp
JWT_SECRET=your-secret-key-change-in-production
PORT=3001
```

## API Endpoints

### Auth
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login user

### Rooms
- `GET /api/rooms` - List all rooms
- `POST /api/rooms` - Create new room
- `GET /api/rooms/:roomId/messages` - Get room messages

## Socket Events

### Client → Server
- `join-room(roomId)` - Join a chat room
- `send-message({ content })` - Send a message
- `typing(boolean)` - Typing indicator

### Server → Client
- `room-messages(messages[])` - Initial message history
- `new-message(message)` - New message received
- `user-joined({ username, userId })` - User joined room
- `user-left({ username, userId })` - User left room
- `user-typing({ userId, username, isTyping })` - Typing status

## Deployment

The app is deployed via Tailscale Funnel at:
**https://instabox-vps.tail0a4a75.ts.net/xcodeine**

## License

MIT