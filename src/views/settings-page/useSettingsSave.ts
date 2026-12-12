import { useRef, useState } from 'react'

import { useSession } from '@/features/auth/session-management'

export function useSettingsSave() {
  const { sessionId, createSessionGuard } = useSession()
  const activeRef = useRef<{ sessionId: number; isSessionCurrent: () => boolean } | null>(null)
  const [active, setActive] = useState<{ sessionId: number } | null>(null)

  const beginSave = (): (() => void) | null => {
    if (activeRef.current?.isSessionCurrent()) return null
    const operation = { sessionId, isSessionCurrent: createSessionGuard() }
    if (!operation.isSessionCurrent()) return null
    activeRef.current = operation
    setActive(operation)

    return () => {
      if (activeRef.current !== operation) return
      activeRef.current = null
      setActive(null)
    }
  }

  return { beginSave, saveDisabled: active?.sessionId === sessionId }
}
