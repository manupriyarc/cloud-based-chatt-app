import express from "express"
import dotenv from "dotenv"
import cookieParser from "cookie-parser"
import cors from "cors"
import path from "path"
import { createServer } from "http"
import { Server } from "socket.io"

import { connectDB } from "./lib/db.js"
import authRoutes from "./routes/auth.route.js"
import messageRoutes from "./routes/message.route.js"
import Message from "./models/message.model.js"

dotenv.config()
const PORT = process.env.PORT || 5001
const __dirname = path.resolve()

const app = express()

// HTTP and WebSocket server
const httpServer = createServer(app)
export const io = new Server(httpServer, {
  cors: {
    origin: ["http://localhost:5173", "http://localhost:3000"], // Add multiple origins if needed
    methods: ["GET", "POST"],
    credentials: true,
  },
  transports: ["websocket", "polling"], // Allow fallback to polling
  pingTimeout: 60000,
  pingInterval: 25000,
})

// Store userId => socketId map
const userSocketMap = {} // { userId: socketId }

export const getReceiverSocketId = (userId) => {
  return userSocketMap[userId]
}

export const getOnlineUsers = () => {
  return Object.keys(userSocketMap)
}

// Socket.IO handlers
io.on("connection", async (socket) => {
  console.log("✅ A user connected:", socket.id)

  const userId = socket.handshake.query.userId
  console.log("🔍 User ID from handshake:", userId)

  if (userId && userId !== "undefined" && userId !== "null") {
    // Remove any existing socket for this user
    const existingSocketId = userSocketMap[userId]
    if (existingSocketId && existingSocketId !== socket.id) {
      console.log(`🔄 Replacing existing socket ${existingSocketId} with ${socket.id} for user ${userId}`)
    }

    userSocketMap[userId] = socket.id
    socket.join(userId) // Join a room for direct messaging
    console.log(`✅ User ${userId} mapped to socket ${socket.id}`)

    // When user comes online, mark their pending messages as delivered
    try {
      const pendingMessages = await Message.find({
        receiverId: userId,
        deliveredTo: { $ne: userId }, // Messages not yet delivered to this user
      })

      console.log(`📬 User ${userId} came online. Found ${pendingMessages.length} pending messages`)

      for (const msg of pendingMessages) {
        // Mark as delivered
        if (!msg.deliveredTo.includes(userId)) {
          msg.deliveredTo.push(userId)
          await msg.save()

          // Notify sender about delivery
          const senderSocketId = getReceiverSocketId(msg.senderId.toString())
          if (senderSocketId) {
            io.to(senderSocketId).emit("messageDelivered", {
              messageId: msg._id,
              userId: userId,
            })
            console.log(`✅ Delivery notification sent for pending message ${msg._id}`)
          }
        }
      }
    } catch (error) {
      console.error("❌ Error marking pending messages as delivered:", error)
    }

    // Broadcast updated online users list
    const onlineUsers = getOnlineUsers()
    console.log("👥 Broadcasting online users:", onlineUsers)
    io.emit("getOnlineUsers", onlineUsers)
  } else {
    console.log("⚠️ Invalid userId in socket connection")
  }

  // Heartbeat to keep connection alive
  const heartbeat = setInterval(() => {
    socket.emit("ping")
  }, 30000)

  socket.on("pong", () => {
    console.log("💓 Heartbeat received from", socket.id)
  })

  socket.on("typing", ({ from, to }) => {
    console.log(`⌨️ Typing event: ${from} -> ${to}`)
    if (to && userSocketMap[to]) {
      io.to(to).emit("typing", { from })
    }
  })

  // Handle message delivered status
  socket.on("messageDelivered", async ({ messageId, userId }) => {
    try {
      console.log(`✅ Processing delivery confirmation for message ${messageId} by user ${userId}`)
      const message = await Message.findById(messageId)
      if (message && !message.deliveredTo.includes(userId)) {
        message.deliveredTo.push(userId)
        await message.save()

        // Notify sender
        const senderSocketId = getReceiverSocketId(message.senderId.toString())
        if (senderSocketId) {
          io.to(senderSocketId).emit("messageDelivered", {
            messageId,
            userId,
          })
          console.log(`📤 Delivery notification sent to sender for message ${messageId}`)
        }
      }
    } catch (error) {
      console.error("❌ Error updating delivery status:", error)
    }
  })

  // Handle message seen status
  socket.on("messageSeen", async ({ messageId, userId }) => {
    try {
      console.log(`👁️ Processing seen confirmation for message ${messageId} by user ${userId}`)
      const message = await Message.findById(messageId)
      if (message && !message.seenBy.includes(userId)) {
        message.seenBy.push(userId)
        message.seenAt = new Date()
        await message.save()

        // Notify sender
        const senderSocketId = getReceiverSocketId(message.senderId.toString())
        if (senderSocketId) {
          io.to(senderSocketId).emit("messageSeen", {
            messageId,
            seenBy: userId,
            seenAt: message.seenAt,
          })
          console.log(`👁️ Seen notification sent to sender for message ${messageId}`)
        }
      }
    } catch (error) {
      console.error("❌ Error updating seen status:", error)
    }
  })

  socket.on("disconnect", (reason) => {
    console.log("❌ A user disconnected:", socket.id, "Reason:", reason)
    clearInterval(heartbeat)

    // Remove from userSocketMap
    for (const [uid, socketId] of Object.entries(userSocketMap)) {
      if (socketId === socket.id) {
        delete userSocketMap[uid]
        console.log(`🗑️ User ${uid} removed from socket map`)
        break
      }
    }

    // Broadcast updated online users list
    const onlineUsers = getOnlineUsers()
    console.log("👥 Broadcasting updated online users after disconnect:", onlineUsers)
    io.emit("getOnlineUsers", onlineUsers)
  })

  // Handle connection errors
  socket.on("error", (error) => {
    console.error("❌ Socket error:", error)
  })
})

// Middleware
app.use(
  cors({
    origin: ["http://localhost:5173", "http://localhost:3000"], // Add multiple origins
    credentials: true,
  }),
)
app.use(cookieParser())
app.use(express.json({ limit: "20mb" }))
app.use(express.urlencoded({ extended: true, limit: "20mb" }))

// Routes
app.use("/api/auth", authRoutes)
app.use("/api/messages", messageRoutes)

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({
    status: "OK",
    timestamp: new Date().toISOString(),
    onlineUsers: getOnlineUsers().length,
  })
})

// Serve frontend (production)
if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(__dirname, "../frontend/dist")))

  app.get("*", (req, res) => {
    res.sendFile(path.join(__dirname, "../frontend/dist/index.html"))
  })
}

// Connect DB & Start Server
httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 Server running on PORT: ${PORT}`)
  console.log(`🌐 Server accessible at http://localhost:${PORT}`)
  connectDB()
})