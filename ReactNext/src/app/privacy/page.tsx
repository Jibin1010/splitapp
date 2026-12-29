import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Privacy Policy — SplitLedger',
  description: 'How SplitLedger handles account info, receipts, and shared bills.',
}

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-neutral-900">
      <div className="mb-8">
        <Link href="/" className="text-sm font-medium text-neutral-600 hover:underline">
          ← Back to SplitLedger
        </Link>
        <h1 className="mt-4 text-3xl font-bold tracking-tight">Privacy Policy</h1>
        <p className="mt-2 text-sm text-neutral-500">Last updated: December 29, 2026</p>
      </div>

      <div className="space-y-6 text-sm leading-6 text-neutral-700">
        <section>
          <h2 className="text-base font-semibold text-neutral-900">1. Information We Collect</h2>
          <p className="mt-2">
            When you sign in to SplitLedger using Google Sign-In, we only request basic profile
            information (your name, email address, and profile photo). If you choose to verify your
            phone number via WhatsApp or Telegram, we store your verified phone number to help you
            sync and share bills across devices.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">2. Receipt Scanning</h2>
          <p className="mt-2">
            When you upload or take a photo of a receipt to split expenses, the image is processed
            to extract items, prices, taxes, and totals so you can divide the bill. We do not sell
            your receipt images or personal data to third parties.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">3. Shared Bills &amp; Cloud Sync</h2>
          <p className="mt-2">
            Bills, participants, and payment records you choose to save to your cloud account are
            stored securely so you can access them from your web browser and mobile app. Guest mode
            keeps data locally on your device.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">4. Google API Limited Use</h2>
          <p className="mt-2">
            SplitLedger&apos;s use and transfer of information received from Google APIs adheres to
            the Google API Services User Data Policy, including the Limited Use requirements.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">5. Data Deletion &amp; Contact</h2>
          <p className="mt-2">
            You can unlink your phone number, delete saved bills, or sign out at any time from your
            account settings. For privacy or account deletion requests, please contact the
            developer email listed on the SplitLedger Google sign-in consent screen.
          </p>
        </section>
      </div>
    </main>
  )
}
