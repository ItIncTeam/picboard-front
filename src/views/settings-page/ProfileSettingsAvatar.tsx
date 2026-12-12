import { useState } from 'react'

import { useSession } from '@/features/auth/session-management'
import {
  AvatarDraftPicker,
  deleteAndSynchronizeProfileAvatar,
  exportAvatarCrop,
  synchronizeProfileAvatar,
  uploadAndSetProfileAvatar,
  type AvatarCropSelection,
  type AvatarSyncOperation,
  type AvatarSyncResult,
} from '@/features/edit-profile-avatar'

type ProfileSettingsAvatarProps = {
  onSaveStart: () => (() => void) | null
  saveDisabled: boolean
}

export function ProfileSettingsAvatar({ onSaveStart, saveDisabled }: ProfileSettingsAvatarProps) {
  const { user, createCurrentUserSynchronizer, createSessionGuard } = useSession()
  const [pending, setPending] = useState<{
    operation: AvatarSyncOperation
    isSessionCurrent: () => boolean
  } | null>(null)

  if (!user) return null

  const applyResult = (result: AvatarSyncResult, isSessionCurrent: () => boolean): void => {
    if (!isSessionCurrent()) return
    setPending(
      result.status === 'sync-pending' ? { operation: result.operation, isSessionCurrent } : null,
    )
  }

  const saveAvatar = async (selection: AvatarCropSelection): Promise<void> => {
    const isSessionCurrent = createSessionGuard()
    const synchronize = createCurrentUserSynchronizer()
    const file = await exportAvatarCrop(selection)
    if (!isSessionCurrent()) throw new Error('The session changed while exporting the avatar.')
    const result = await uploadAndSetProfileAvatar(file, synchronize, { isSessionCurrent })
    applyResult(result, isSessionCurrent)
  }

  const deleteAvatar = async (): Promise<void> => {
    const isSessionCurrent = createSessionGuard()
    const result = await deleteAndSynchronizeProfileAvatar(
      user.id,
      createCurrentUserSynchronizer(),
      isSessionCurrent,
    )
    applyResult(result, isSessionCurrent)
  }

  const retrySync = async (): Promise<void> => {
    if (!pending || !pending.isSessionCurrent()) return
    const result = await synchronizeProfileAvatar(
      pending.operation,
      createCurrentUserSynchronizer(),
      pending.isSessionCurrent,
    )
    applyResult(result, pending.isSessionCurrent)
  }

  return (
    <AvatarDraftPicker
      initialSavedAvatarUrl={user.avatar?.url ?? null}
      onDeleteAvatar={deleteAvatar}
      onSaveAvatar={saveAvatar}
      onRetrySync={retrySync}
      syncPending={pending !== null}
      onSaveStart={onSaveStart}
      saveDisabled={saveDisabled}
    />
  )
}
