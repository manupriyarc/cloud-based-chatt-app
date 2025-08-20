"use client"

import { useAuthStore } from "../store/useAuthStore"
import { Wifi, WifiOff, RotateCcw } from "lucide-react"

const ConnectionStatus = () => {
  const { isConnected, reconnectSocket } = useAuthStore()

  if (isConnected) {
    return (
      <div className="flex items-center gap-2 text-green-500 text-sm">
        <Wifi size={16} />
        <span>Connected</span>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 text-red-500 text-sm">
      <WifiOff size={16} />
      <span>Disconnected</span>
      <button onClick={reconnectSocket} className="btn btn-xs btn-ghost" title="Reconnect">
        <RotateCcw size={12} />
      </button>
    </div>
  )
}

export default ConnectionStatus