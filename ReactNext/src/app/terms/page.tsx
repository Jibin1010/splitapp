import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Terms of Service — SplitLedger',
  description: 'Terms of service for using SplitLedger.',
}

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-neutral-900">
      <div className="mb-8">
        <Link href="/" className="text-sm font-medium text-neutral-600 hover:underline">
          ← Back to SplitLedger
        </Link>
        <h1 className="mt-4 text-3xl font-bold tracking-tight">Terms of Service</h1>
        <p className="mt-2 text-sm text-neutral-500">Last updated: December 29, 2026</p>
      </div>

      <div className="space-y-6 text-sm leading-6 text-neutral-700">
        <section>
          <h2 className="text-base font-semibold text-neutral-900">1. Using SplitLedger</h2>
          <p className="mt-2">
            SplitLedger helps you calculate and organize shared expenses with friends and groups.
            By using the web or mobile application, you agree to use it lawfully and accurately
            verify receipt amounts before settling payments.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">2. Receipt Accuracy</h2>
          <p className="mt-2">
            Automated receipt scanning is provided as a convenience. You are responsible for
            reviewing extracted item names, quantities, taxes, discounts, and totals before
            splitting a bill.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">3. Accounts &amp; Availability</h2>
          <p className="mt-2">
            You are responsible for maintaining access to your sign-in method (Google account, email,
            or verified phone). SplitLedger is provided &ldquo;as is&rdquo; without warranties of
            uninterrupted availability.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-neutral-900">4. Changes</h2>
          <p className="mt-2">
            We may update these terms as SplitLedger evolves. Continued use of the service after
            updates constitutes acceptance of the revised terms.
          </p>
        </section>
      </div>
    </main>
  )
}
