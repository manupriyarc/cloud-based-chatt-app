import { create } from "zustand"
import { axiosInstance } from "../lib/axios.js"
import toast from "react-hot-toast"
import { io } from "socket.io-client"

const BASE_URL = import.meta.env.MODE === "development" ? "http://localhost:5001" : "/"

export const useAuthStore = create((set, get) => ({
  authUser: null,
  isSigningUp: false,
  isLoggingIn: false,
  isUpdatingProfile: false,
  isCheckingAuth: true,
  onlineUsers: [],
  socket: null,
  isConnected: false,

  checkAuth: async () => {
    try {
      const res = await axiosInstance.get("/auth/check")
      set({ authUser: res.data })
      get().connectSocket()
    } catch (error) {
      console.log("Error in checkAuth:", error)
      set({ authUser: null })
    } finally {
      set({ isCheckingAuth: false })
    }
  },

  signup: async (data) => {
    set({ isSigningUp: true })
    try {
      const res = await axiosInstance.post("/auth/signup", data)
      set({ authUser: res.data })
      toast.success("Account created successfully")
      get().connectSocket()
    } catch (error) {
      toast.error(error.response.data.message)
    } finally {
      set({ isSigningUp: false })
    }
  },

  login: async (data) => {
    set({ isLoggingIn: true })
    try {
      const res = await axiosInstance.post("/auth/login", data)
      set({ authUser: res.data })
      toast.success("Logged in successfully")
      get().connectSocket()
    } catch (error) {
      toast.error(error.response.data.message)
    } finally {
      set({ isLoggingIn: false })
    }
  },

  logout: async () => {
    try {
      await axiosInstance.post("/auth/logout")
      set({ authUser: null, onlineUsers: [], isConnected: false })
      toast.success("Logged out successfully")
      get().disconnectSocket()
    } catch (error) {
      toast.error(error.response.data.message)
    }
  },

  updateProfile: async (data) => {
    set({ isUpdatingProfile: true })
    try {
      const res = await axiosInstance.put("/auth/update-profile", data)
      set({ authUser: res.data })
      toast.success("Profile updated successfully")
    } catch (error) {
      console.log("error in update profile:", error)
      toast.error(error.response.data.message)
    } finally {
      set({ isUpdatingProfile: false })
    }
  },

  connectSocket: () => {
    const { authUser, socket } = get()
    if (!authUser) {
      console.log("❌ Cannot connect socket: No authenticated user")
      return
    }

    if (socket?.connected) {
      console.log("✅ Socket already connected")
      return
    }

    console.log("🔄 Attempting to connect socket for user:", authUser._id)

    const newSocket = io(BASE_URL, {
      query: {
        userId: authUser._id,
      },
      transports: ["websocket", "polling"], // Allow fallback to polling
      timeout: 20000,
      forceNew: true, // Force new connection
    })

    // Connection event handlers
    newSocket.on("connect", () => {
      console.log("✅ Socket connected successfully:", newSocket.id)
      set({ socket: newSocket, isConnected: true })
    })

    newSocket.on("connect_error", (error) => {
      console.error("❌ Socket connection error:", error)
      set({ isConnected: false })
      toast.error("Connection failed. Retrying...")
    })

    newSocket.on("disconnect", (reason) => {
      console.log("❌ Socket disconnected:", reason)
      set({ isConnected: false })

      // Auto-reconnect after a delay
      setTimeout(() => {
        if (get().authUser && !get().socket?.connected) {
          console.log("🔄 Attempting to reconnect...")
          get().connectSocket()
        }
      }, 3000)
    })

    newSocket.on("reconnect", (attemptNumber) => {
      console.log("✅ Socket reconnected after", attemptNumber, "attempts")
      set({ isConnected: true })
      toast.success("Connection restored")
    })

    newSocket.on("getOnlineUsers", (userIds) => {
      console.log("👥 Online users updated:", userIds)
      set({ onlineUsers: userIds })
    })

    // Global message listener for delivery confirmation
    newSocket.on("newMessage", (newMessage) => {
      console.log("🔔 Received new message globally:", newMessage._id, "from:", newMessage.senderId)

      // Only handle delivery confirmation, don't add to any chat
      if (newMessage.receiverId === authUser._id) {
        console.log("📨 Auto-confirming delivery for received message")
        newSocket.emit("messageDelivered", {
          messageId: newMessage._id,
          userId: authUser._id,
        })
      }
    })

    // Set socket immediately to prevent multiple connections
    set({ socket: newSocket })
  },

  disconnectSocket: () => {
    const { socket } = get()
    if (socket?.connected) {
      console.log("🔌 Disconnecting socket")
      socket.disconnect()
      set({ socket: null, isConnected: false, onlineUsers: [] })
    }
  },

  // Manual reconnect function
  reconnectSocket: () => {
    console.log("🔄 Manual socket reconnection triggered")
    get().disconnectSocket()
    setTimeout(() => {
      get().connectSocket()
    }, 1000)
  },
}))