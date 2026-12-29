'use client'

import * as React from 'react'
import { CheckCircle2, Clock, ShieldCheck, Sparkles } from 'lucide-react'

interface VerificationSuccessProps {
  phoneNumber: string
  channel?: 'telegram' | 'whatsapp'
  verificationAction?: 'ACCOUNT_CREATION' | 'VERIFICATION' | null
  verificationCount?: number | null
  verifiedTimestamp?: string | null
  subtext?: string
}

export function VerificationSuccess({
  phoneNumber,
  channel = 'telegram',
  verificationAction,
  verificationCount,
  verifiedTimestamp,
  subtext,
}: VerificationSuccessProps) {
  const isAccountCreation = verificationAction === 'ACCOUNT_CREATION'
  const title = isAccountCreation
    ? 'Account Created & Verified!'
    : channel === 'whatsapp'
      ? 'WhatsApp Verified!'
      : 'Telegram Verified!'

  const resolvedSubtext =
    subtext ||
    (isAccountCreation
      ? 'Welcome to SplitLedger! Your new account was created and your phone number is verified. Redirecting to your workspace...'
      : 'Your phone number has been verified securely. Redirecting to your workspace...')

  return (
    <div className="py-6 flex flex-col items-center justify-center text-center space-y-3 animate-in zoom-in-95 duration-200">
      <div
        className={`relative flex items-center justify-center size-16 rounded-full shadow-sm ${
          isAccountCreation ? 'bg-indigo-100/80 text-indigo-600' : 'bg-emerald-100/80 text-emerald-600'
        }`}
      >
        <CheckCircle2 className="size-9 stroke-[2.5]" />
        <span
          className={`absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full text-white shadow-xs ${
            isAccountCreation ? 'bg-indigo-600' : 'bg-emerald-600'
          }`}
        >
          {isAccountCreation ? <Sparkles className="size-3" /> : <ShieldCheck className="size-3" />}
        </span>
      </div>

      <div className="space-y-1.5">
        <h3 className="text-base font-extrabold text-slate-900 tracking-tight">
          {title}
        </h3>
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <p className="font-mono text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md inline-block">
            {phoneNumber}
          </p>
          {(verificationAction || verificationCount) && (
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold ${
                isAccountCreation
                  ? 'bg-indigo-50 text-indigo-700 border border-indigo-200/70'
                  : 'bg-sky-50 text-sky-700 border border-sky-200/70'
              }`}
            >
              {isAccountCreation
                ? `Account Creation • #${verificationCount ?? 1}`
                : `Verification #${verificationCount ?? 1}`}
            </span>
          )}
        </div>
        {verifiedTimestamp && (
          <p className="flex items-center justify-center gap-1 font-mono text-[11px] text-slate-500 pt-0.5">
            <Clock className="size-3 text-slate-400" />
            <span>{verifiedTimestamp}</span>
          </p>
        )}
      </div>

      <p className="text-xs text-slate-500 max-w-xs">{resolvedSubtext}</p>

      <div className="flex items-center gap-1.5 pt-2 text-[11px] font-semibold text-emerald-800">
        <span className="inline-block size-3.5 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
        <span>Loading SplitLedger...</span>
      </div>
    </div>
  )
}

