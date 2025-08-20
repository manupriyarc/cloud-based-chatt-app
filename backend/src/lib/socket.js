import http from "http"
import express from "express"
import { Server } from "socket.io"
import mongoose from "mongoose"
import Message from "../models/message.model.js"
import User from "../models/user.model.js" // ✅ Required for updating lastSeen

const app = express()
const server = http.createServer(app)

const io = new Server(server, {
  cors: {
    origin: ["http://localhost:5173"],
    methods: ["GET", "POST"],
    credentials: true,
  },
})

const userSocketMap = {}

// Get socket ID for a user
export function getReceiverSocketId(userId) {
  return userSocketMap[userId]
}

export function getOnlineUsers() {
  return Object.keys(userSocketMap)
}

io.on("connection", (socket) => {
  console.log("✅ User connected:", socket.id)

  const userId = socket.handshake.query.userId
  if (userId && userId !== "undefined") {
    userSocketMap[userId] = socket.id
    console.log(`User ${userId} mapped to socket ${socket.id}`)

    // Broadcast updated online users
    io.emit("getOnlineUsers", Object.keys(userSocketMap))
  }

  socket.on("confirmDelivery", async ({ messageId, userId }) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(messageId)) return

      const message = await Message.findById(messageId)
      if (!message) return

      if (!message.deliveredTo.includes(userId)) {
        message.deliveredTo.push(userId)
        await message.save()

        const senderSocketId = getReceiverSocketId(message.senderId.toString())
        if (senderSocketId) {
          io.to(senderSocketId).emit("messageDelivered", {
            messageId,
            userId,
            deliveredTo: message.deliveredTo,
          })
        }
      }
    } catch (err) {
      console.error("Error confirming delivery:", err)
    }
  })

  socket.on("markAsSeen", async ({ messageId, userId }) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(messageId)) return

      const message = await Message.findById(messageId)
      if (!message) return

      if (!message.seenBy.includes(userId)) {
        message.seenBy.push(userId)
        message.seenAt = new Date()
        await message.save()

        const senderSocketId = getReceiverSocketId(message.senderId.toString())
        if (senderSocketId) {
          io.to(senderSocketId).emit("messageSeen", {
            messageId,
            seenBy: userId,
            seenAt: message.seenAt,
            seenByArray: message.seenBy,
          })
        }
      }
    } catch (err) {
      console.error("Error marking as seen:", err)
    }
  })

  socket.on("typing", ({ from, to }) => {
    const receiverSocketId = userSocketMap[to]
    if (receiverSocketId) {
      io.to(receiverSocketId).emit("typing", { from })
    }
  })

  socket.on("stopTyping", ({ from, to }) => {
    const receiverSocketId = userSocketMap[to]
    if (receiverSocketId) {
      io.to(receiverSocketId).emit("stopTyping", { from })
    }
  })

  // 🔻 Handle Disconnect and Update Last Seen
  socket.on("disconnect", async () => {
    console.log("❌ User disconnected:", socket.id)

    for (const [uid, sockId] of Object.entries(userSocketMap)) {
      if (sockId === socket.id) {
        delete userSocketMap[uid]
        console.log(`User ${uid} removed from socket map`)

        // ✅ Update lastSeen in the database
        try {
          await User.findByIdAndUpdate(uid, {
            lastSeen: new Date(),
          })

          // Broadcast to others that the user is now offline with last seen
          io.emit("userOffline", { userId: uid, lastSeen: new Date() })
        } catch (err) {
          console.error("Failed to update lastSeen for user:", uid, err)
        }

        break
      }
    }

    io.emit("getOnlineUsers", Object.keys(userSocketMap))
  })
})

export { io, app, server }
