import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

dotenv.config();

const app = express();
const httpServer = createServer(app);

// Allow all origins in production (configure properly for production)
const corsOrigin = process.env.CLIENT_URL || '*';
const io = new Server(httpServer, {
  cors: { origin: corsOrigin, methods: ['GET', 'POST'], credentials: true }
});

app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(express.json());

// Health check endpoint for Render
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// MongoDB connection
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/chatapp';
mongoose.connect(MONGO_URI)
  .then(() => console.log('✅ MongoDB connected'))
  .catch(err => console.error('❌ MongoDB error:', err));

// Models
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  color: { type: String, default: () => '#' + Math.floor(Math.random()*16777215).toString(16).padStart(6, '0') }
});

const messageSchema = new mongoose.Schema({
  room: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  content: { type: String, required: true },
  type: { type: String, enum: ['text', 'system'], default: 'text' }
}, { timestamps: true });

const roomSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  description: String,
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const User = mongoose.model('User', userSchema);
const Message = mongoose.model('Message', messageSchema);
const Room = mongoose.model('Room', roomSchema);

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

// Auth middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// REST API Routes
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

    const existing = await User.findOne({ username });
    if (existing) return res.status(409).json({ error: 'Username taken' });

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ username, password: hashed });
    const token = jwt.sign({ id: user._id, username }, JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user: { id: user._id, username, color: user.color } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const user = await User.findOne({ username });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user._id, username }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user._id, username, color: user.color } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/rooms', authenticateToken, async (req, res) => {
  const rooms = await Room.find().populate('createdBy', 'username').sort({ createdAt: -1 });
  res.json(rooms);
});

app.post('/api/rooms', authenticateToken, async (req, res) => {
  try {
    const { name, description } = req.body;
    const room = await Room.create({ name, description, createdBy: req.user.id });
    await room.populate('createdBy', 'username');
    res.status(201).json(room);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/rooms/:roomId/messages', authenticateToken, async (req, res) => {
  const messages = await Message.find({ room: req.params.roomId })
    .populate('user', 'username color')
    .sort({ createdAt: 1 })
    .limit(100);
  res.json(messages);
});

// Socket.io
const userSockets = new Map(); // userId -> socketId

io.use(async (socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Authentication required'));

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    socket.userId = decoded.id;
    socket.username = decoded.username;
    next();
  } catch (err) {
    next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  console.log(`🔌 ${socket.username} connected`);
  userSockets.set(socket.userId, socket.id);

  // Join room
  socket.on('join-room', async (roomId) => {
    socket.join(roomId);
    socket.currentRoom = roomId;

    // Notify others
    socket.to(roomId).emit('user-joined', { username: socket.username, userId: socket.userId });

    // Send recent messages
    const messages = await Message.find({ room: roomId })
      .populate('user', 'username color')
      .sort({ createdAt: 1 })
      .limit(50);
    socket.emit('room-messages', messages);
  });

  // Send message
  socket.on('send-message', async (data) => {
    if (!socket.currentRoom) return;

    const message = await Message.create({
      room: socket.currentRoom,
      user: socket.userId,
      content: data.content,
      type: 'text'
    });
    await message.populate('user', 'username color');

    io.to(socket.currentRoom).emit('new-message', message);
  });

  // Typing indicator
  socket.on('typing', (isTyping) => {
    if (socket.currentRoom) {
      socket.to(socket.currentRoom).emit('user-typing', {
        userId: socket.userId,
        username: socket.username,
        isTyping
      });
    }
  });

  // Disconnect
  socket.on('disconnect', () => {
    console.log(`🔌 ${socket.username} disconnected`);
    userSockets.delete(socket.userId);
    if (socket.currentRoom) {
      socket.to(socket.currentRoom).emit('user-left', { username: socket.username, userId: socket.userId });
    }
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server running on port ${PORT}`);
});