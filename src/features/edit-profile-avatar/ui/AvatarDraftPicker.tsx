'use client'

import { type ChangeEvent, useRef, useState } from 'react'

import { useI18n } from '@/shared/lib/i18n'
import { Button } from '@/shared/ui/button'

import { ACCEPTED_AVATAR_MIME_TYPES, type AvatarCropSelection } from '../model/avatarDraft'
import { useAvatarDraft } from '../model/useAvatarDraft'
import { AvatarCropper } from './AvatarCropper'
import { AvatarDeleteConfirm } from './AvatarDeleteConfirm'
import styles from './avatar-draft-picker.module.css'

export type OnDeleteAvatar = () => Promise<void>

type AvatarDraftPickerProps = {
  initialSavedAvatarUrl: string | null
  onDeleteAvatar: OnDeleteAvatar
  onSaveAvatar?: (selection: AvatarCropSelection) => Promise<void>
  onRetrySync?: () => Promise<void>
  syncPending?: boolean
  onSaveStart?: () => (() => void) | null
  saveDisabled?: boolean
}

export function AvatarDraftPicker({
  initialSavedAvatarUrl,
  onDeleteAvatar,
  onSaveAvatar,
  onRetrySync,
  syncPending = false,
  onSaveStart,
  saveDisabled = false,
}: AvatarDraftPickerProps) {
  const { t } = useI18n()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isDeletingRef = useRef(false)
  const isSavingRef = useRef(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deletedAvatarUrl, setDeletedAvatarUrl] = useState<string | null>(null)
  const savedAvatarUrl = initialSavedAvatarUrl === deletedAvatarUrl ? null : initialSavedAvatarUrl
  const disabled = isDeleting || isSaving || syncPending || saveDisabled
  const {
    cancelCandidate,
    cancelDraft,
    candidate,
    confirmCandidate,
    draft,
    error,
    rejectCandidate,
    selectFile,
  } = useAvatarDraft()

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (disabled || isSavingRef.current || isDeletingRef.current) {
      return
    }

    const [file] = Array.from(event.currentTarget.files ?? [])

    if (file) {
      setSaveError(null)
      selectFile(file)
    }

    event.currentTarget.value = ''
  }

  const closeDeleteConfirm = (): void => {
    if (isDeletingRef.current) {
      return
    }

    setDeleteError(null)
    setIsDeleteModalOpen(false)
  }

  const openDeleteConfirm = (): void => {
    if (!savedAvatarUrl || disabled || isDeletingRef.current || isSavingRef.current) {
      return
    }

    setDeleteError(null)
    setIsDeleteModalOpen(true)
  }

  const confirmDelete = async (): Promise<void> => {
    if (
      isDeletingRef.current ||
      isSavingRef.current ||
      syncPending ||
      saveDisabled ||
      !savedAvatarUrl
    ) {
      return
    }

    const finishSave = onSaveStart?.()
    if (finishSave === null) return
    isDeletingRef.current = true
    setDeleteError(null)
    setIsDeleting(true)

    try {
      await onDeleteAvatar()
    } catch {
      setDeleteError(t.profile.avatar.deleteFailed)
      isDeletingRef.current = false
      setIsDeleting(false)

      return
    } finally {
      finishSave?.()
    }

    setDeletedAvatarUrl(savedAvatarUrl)
    isDeletingRef.current = false
    setIsDeleting(false)
    setIsDeleteModalOpen(false)
  }

  const saveCrop = async (candidateId: number, selection: AvatarCropSelection): Promise<void> => {
    if (disabled || isSavingRef.current || isDeletingRef.current || candidate?.id !== candidateId)
      return
    if (!onSaveAvatar) {
      confirmCandidate(candidateId, selection)
      return
    }

    const finishSave = onSaveStart?.()
    if (finishSave === null) return
    isSavingRef.current = true
    setIsSaving(true)
    setSaveError(null)
    try {
      await onSaveAvatar(selection)
      cancelCandidate(candidateId)
      cancelDraft()
      setDeletedAvatarUrl(null)
    } catch {
      setSaveError(t.profile.avatar.saveFailed)
    } finally {
      finishSave?.()
      isSavingRef.current = false
      setIsSaving(false)
    }
  }

  const retrySync = async (): Promise<void> => {
    if (!onRetrySync || isSavingRef.current || isDeletingRef.current || saveDisabled) return
    const finishSave = onSaveStart?.()
    if (finishSave === null) return
    isSavingRef.current = true
    setIsSaving(true)
    try {
      await onRetrySync()
    } finally {
      finishSave?.()
      isSavingRef.current = false
      setIsSaving(false)
    }
  }

  const errorMessage = error ? t.profile.avatar[error] : null
  let avatarContent = <div aria-hidden className={styles.previewPlaceholder} />

  if (candidate) {
    avatarContent = (
      <AvatarCropper
        candidate={candidate}
        disabled={disabled}
        key={candidate.id}
        onCancel={cancelCandidate}
        onError={rejectCandidate}
        onSave={(id, selection) => void saveCrop(id, selection)}
      />
    )
  } else if (draft) {
    avatarContent = (
      // Object URLs are browser-local and cannot use the Next.js image optimizer.
      // eslint-disable-next-line @next/next/no-img-element
      <img alt={t.profile.avatar.previewAlt} className={styles.preview} src={draft.previewUrl} />
    )
  } else if (savedAvatarUrl) {
    avatarContent = (
      // The saved URL belongs to the server-backed Avatar, not to a local object URL.
      // eslint-disable-next-line @next/next/no-img-element
      <img alt={t.profile.avatar.previewAlt} className={styles.preview} src={savedAvatarUrl} />
    )
  }

  return (
    <section aria-label={t.profile.avatar.title} className={styles.root}>
      <input
        ref={fileInputRef}
        accept={ACCEPTED_AVATAR_MIME_TYPES.join(',')}
        aria-label={t.profile.avatar.selectPhoto}
        className={styles.fileInput}
        disabled={disabled}
        onChange={handleFileChange}
        tabIndex={-1}
        type="file"
      />

      {avatarContent}

      {!candidate ? (
        <div className={styles.actions}>
          <Button
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            type="button"
            variant="outlined"
          >
            {draft || savedAvatarUrl ? t.profile.avatar.replacePhoto : t.profile.avatar.selectPhoto}
          </Button>
          {draft ? (
            <Button disabled={disabled} onClick={cancelDraft} type="button" variant="textButton">
              {t.profile.avatar.cancel}
            </Button>
          ) : null}
          {savedAvatarUrl ? (
            <Button
              disabled={disabled}
              onClick={openDeleteConfirm}
              type="button"
              variant="textButton"
            >
              {t.profile.avatar.deletePhoto}
            </Button>
          ) : null}
        </div>
      ) : null}

      {errorMessage ? <p role="alert">{errorMessage}</p> : null}
      {saveError ? <p role="alert">{saveError}</p> : null}
      {syncPending ? (
        <div>
          <p role="alert">{t.profile.avatar.syncPending}</p>
          <Button
            disabled={isSaving || saveDisabled}
            onClick={() => void retrySync()}
            type="button"
          >
            {t.profile.avatar.retrySync}
          </Button>
        </div>
      ) : null}

      <AvatarDeleteConfirm
        errorMessage={deleteError}
        isDeleting={isDeleting}
        onCloseAction={closeDeleteConfirm}
        onConfirmAction={() => void confirmDelete()}
        open={isDeleteModalOpen}
      />
    </section>
  )
}
