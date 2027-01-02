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

## Email OTP & Room Passwords

New accounts require email verification: `POST /api/auth/register` emails a 6-digit code (bcrypt-hashed at rest, expires in 10 minutes, max 5 attempts, rate-limited), then `POST /api/auth/verify-otp` creates the account. Existing accounts keep working with username + password (email also accepted at login).

Required server env vars (set on the Render `chat-api` service; without them registration returns `503 SMTP_NOT_CONFIGURED` and no account/code is created):

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=<Gmail App Password, not your account password>
SMTP_FROM=you@gmail.com
```

Any SMTP provider works with the same five variables (use port 465 for implicit TLS).

Rooms may have an optional password (bcrypt-hashed). Joining a protected room requires it via `POST /api/rooms/:id/join`; message history and socket join/send are restricted to room members.

## File & photo sharing
Rooms support photo/file attachments (max 10 MB) via the 📎 button. Files are stored in MongoDB GridFS (no paid storage), validated by extension allowlist + magic bytes (executables/scripts/HTML/SVG and double extensions blocked), filenames sanitised, uploads rate-limited, and downloads require authentication plus room membership. Images preview inline; every attachment can be downloaded. The mobile UI uses a dark Instagram-style layout with a bottom navigation bar, full-width chat and a fixed composer; desktop keeps the sidebar.
