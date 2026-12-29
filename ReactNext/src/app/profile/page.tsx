import type { Metadata } from 'next'
import { ProfilePageView } from '@/components/profile/profile-page-view'

export const metadata: Metadata = {
  title: 'Profile — SplitLedger',
  description: 'Manage your connected account, phone number binding, and verification history.',
}

export default function ProfilePage() {
  return <ProfilePageView />
}

