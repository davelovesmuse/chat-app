# Real-Time Chat App 💬

A full-stack real-time chat application built with the MERN stack and Socket.io.

## Features

- 🔐 **JWT Authentication** - Register/login, rotating refresh tokens, email-OTP password reset - 🔒 **End-to-end encryption** - Per-room AES-GCM keys wrapped for members (WebCrypto); server stores ciphertext only. Optional passphrase-encrypted room-key backup (server stores only the encrypted blob; identity keys are not backed up). No forward secrecy or key rotation on member leave; metadata is not encrypted; legacy plaintext stays plaintext and is labelled in the UI.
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
Rooms support photo/file attachments with no application size limit (chunked E2EE upload/download; practical limits are browser, network, Render disk and MongoDB storage) via the 📎 button. Files are stored in MongoDB GridFS (no paid storage), validated by extension allowlist + magic bytes (executables/scripts/HTML/SVG and double extensions blocked), filenames sanitised, uploads rate-limited, and downloads require authentication plus room membership. Images preview inline; every attachment can be downloaded. The mobile UI uses a dark Instagram-style layout with a bottom navigation bar, full-width chat and a fixed composer; desktop keeps the sidebar.


## End-to-end encryption (E2EE)

Messages, stickers, file bytes, captions and file metadata are encrypted in the browser with WebCrypto before they are sent. The server stores ciphertext only and rejects plaintext message/file submissions.

- Each device generates an ECDH P-256 identity key pair; the private key stays in that browser's IndexedDB and only the public key is uploaded.
- Each room (including group rooms) has a random AES-GCM-256 room key. A member who has it wraps a copy for each other member using an ECDH-derived wrapping key; the server stores only wrapped copies. Room passwords remain an access-control check only and are not encryption keys.
- Messages sent before E2EE was enabled are legacy plaintext: they are shown as-is and marked "not encrypted". New messages show a 🔒 marker and rooms show a 🔒 E2EE badge.

### Limits (read this)

- **No key backup.** Private/room keys are not backed up or synced. On a new device or after clearing site data, history stays locked until an existing room member who still has the key comes online and re-wraps it for the new device. If every member loses their keys, encrypted history is unrecoverable.
- A member who joins while nobody with the room key is online cannot read or send until a key holder next opens the room.
- Room keys rotate on member leave/removal (see below); no per-message forward secrecy within a generation.
- Public keys are trusted on first use via the server; verify safety numbers out of band and heed key-change warnings.


## Safety numbers & key rotation (E2EE v2)

- Click the **E2EE · Verify** badge in a room to see each member's safety number and public-key fingerprint; compare out of band. If a member's key changes, a warning banner appears until you acknowledge it after verification.
- Room keys are wrapped with ECDH P-256 + HKDF-SHA-256, bound (salt/info/AAD) to room, sender, recipient and both public-key fingerprints. Messages use AES-GCM with random 96-bit IVs and AAD bound to room/sender/keyId. File chunks (format 3) use per-chunk random 96-bit IVs and AAD bound to fileId/index/chunk-count/final-flag/room/sender/keyId; chunk count and total length are verified on download. Legacy v1 messages/files remain decryptable.
- When a member leaves or is removed by the room creator, the server flags rotation, strips their wrapped keys, and the next online key holder rotates to a fresh room key re-wrapped for remaining members. Previous generations are archived (wrapped only for remaining members) so history stays readable.
- Identity private keys are generated non-extractable and verified on load (`extractable===false`); an extractable/invalid stored key is discarded and a new identity generated (peers will see a key-change warning).
- CSP is strict (`script-src 'self'`, no inline scripts/event handlers, `object-src 'none'`, `frame-ancestors 'none'`); inline styles are limited to `style-src-attr` for React. No third-party scripts are loaded, so SRI is not applicable; the only external stylesheet is Google Fonts CSS, whose contents vary by user agent and cannot carry a fixed SRI hash — self-host fonts if SRI is required. Encrypted metadata is size-limited server-side (IV/keyId/ciphertext, wrapped-key count/fields, filename/MIME lengths, 16 KB JSON bodies).
