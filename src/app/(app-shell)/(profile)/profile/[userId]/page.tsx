import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { ProfilePage } from '@/views/profile-page'
import { getCachedInitialProfile } from '@/views/profile-page/api'

export async function generateMetadata({
  params,
}: PageProps<'/profile/[userId]'>): Promise<Metadata> {
  const { userId } = await params
  const data = await getCachedInitialProfile(userId)
  if (data === null) notFound()

  const title = data.user.username.trim() || 'Profile'
  return {
    title,
    description: (data.user.aboutMe?.trim() || title).slice(0, 160),
  }
}

export default async function Page({ params }: PageProps<'/profile/[userId]'>) {
  const { userId } = await params

  const data = await getCachedInitialProfile(userId)
  if (data === null) notFound()

  return <ProfilePage initialData={data} key={userId} userId={userId} />
}
