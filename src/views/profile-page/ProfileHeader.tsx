'use client'

import Image from 'next/image'
import Link from 'next/link'

import { PersonIcon } from '@/shared/assets'
import { useI18n } from '@/shared/lib/i18n'
import { Button } from '@/shared/ui/button'

import styles from './profile-page.module.css'

export type ProfileHeaderData = {
  avatarUrl: string | null
  aboutMe: string | null
  displayName: string | null
  followersCount: number | null
  followingCount: number | null
  publicationsCount: number | null
  username: string
}

type ProfileHeaderProps = {
  data: ProfileHeaderData
  isOwner: boolean
  showCounters?: boolean
}

export function ProfileHeader({ data, isOwner, showCounters = true }: ProfileHeaderProps) {
  const { t } = useI18n()
  const username = data.username.trim() || t.profile.title
  const avatarLabel = `${username} ${t.profile.avatarSuffix}`
  const hasDisplayName = Boolean(data.displayName?.trim())
  const aboutMe = data.aboutMe?.trim() ? data.aboutMe : t.profile.noInformation

  return (
    <header className={styles.profileHeader}>
      <div className={styles.avatar}>
        {data.avatarUrl ? (
          <Image
            alt={avatarLabel}
            className={styles.avatarImage}
            fill
            sizes="(max-width: 480px) 72px, (max-width: 720px) 96px, 192px"
            src={data.avatarUrl}
            unoptimized
          />
        ) : (
          <PersonIcon
            aria-label={avatarLabel}
            className={styles.avatarIcon}
            focusable="false"
            role="img"
          />
        )}
      </div>

      <div className={styles.profileInfo}>
        <div className={styles.identityRow}>
          <div>
            <h1 className={styles.username} id="profile-title">
              {username}
            </h1>
            {hasDisplayName && <p className={styles.displayName}>{data.displayName}</p>}
          </div>

          {isOwner && (
            <Button asChild variant="outlined">
              <Link href="/settings/profile">{t.profile.settings}</Link>
            </Button>
          )}
        </div>

        {showCounters && (
          <ul className={styles.counters}>
            <li>
              <strong>{data.publicationsCount ?? '—'}</strong>
              <span>{t.profile.publications}</span>
            </li>
            <li>
              <strong>{data.followersCount ?? '—'}</strong>
              <span>{t.profile.followers}</span>
            </li>
            <li>
              <strong>{data.followingCount ?? '—'}</strong>
              <span>{t.profile.following}</span>
            </li>
          </ul>
        )}

        <div className={styles.about}>
          <h2 className={styles.aboutTitle}>{t.profile.about}</h2>
          <p className={styles.bio}>{aboutMe}</p>
        </div>
      </div>
    </header>
  )
}
