'use client'

import { useRouter, useSearchParams } from 'next/navigation'

import { CreatePostFlow } from '@/features/create-post'
import { getSafeCreatePostReturnTo } from '@/shared/lib/router/createPostReturnTo'

import styles from './create-post-page.module.css'

export function CreatePostPage() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const closePage = () => {
    router.replace(getSafeCreatePostReturnTo(searchParams.get('returnTo')))
  }

  return (
    <div className={styles.root}>
      <CreatePostFlow onCloseAction={closePage} />
    </div>
  )
}
