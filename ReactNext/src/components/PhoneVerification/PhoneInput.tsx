'use client'

import * as React from 'react'
import { formatPhoneDisplay, normalizePhoneNumber } from '@/lib/phone-verification/phone'

interface PhoneInputProps {
  value: string
  onChange: (val: string) => void
  countryCode: string
  onCountryCodeChange: (code: string) => void
  disabled?: boolean
  channel?: 'telegram' | 'whatsapp'
}

const COUNTRIES = [
  { code: '91', flag: '🇮🇳', name: 'India (+91)' },
  { code: '1', flag: '🇺🇸', name: 'USA (+1)' },
  { code: '44', flag: '🇬🇧', name: 'UK (+44)' },
  { code: '971', flag: '🇦🇪', name: 'UAE (+971)' },
  { code: '65', flag: '🇸🇬', name: 'Singapore (+65)' },
  { code: '61', flag: '🇦🇺', name: 'Australia (+61)' },
  { code: '49', flag: '🇩🇪', name: 'Germany (+49)' },
  { code: '33', flag: '🇫🇷', name: 'France (+33)' },
]

export function PhoneInput({
  value,
  onChange,
  countryCode,
  onCountryCodeChange,
  disabled,
  channel = 'telegram',
}: PhoneInputProps) {
  const preview = React.useMemo(
    () => normalizePhoneNumber(value, countryCode, { strictDefaultCountry: true }),
    [value, countryCode]
  )

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold text-slate-700">
          {channel === 'whatsapp' ? 'WhatsApp Mobile Number' : 'Mobile Number'}
        </label>
        <span className="text-[11px] font-semibold text-slate-400">
          +{countryCode} automatically added
        </span>
      </div>
      <div className={`flex items-center rounded-xl border border-slate-200 bg-white transition-all ${
        channel === 'whatsapp'
          ? 'focus-within:border-emerald-600 focus-within:ring-4 focus-within:ring-emerald-500/10'
          : 'focus-within:border-[#229ED9] focus-within:ring-4 focus-within:ring-sky-500/10'
      }`}>
        {/* Country Selector */}
        <select
          value={countryCode}
          onChange={(e) => onCountryCodeChange(e.target.value)}
          disabled={disabled}
          aria-label="Country code"
          className="rounded-l-xl border-r border-slate-200 bg-slate-50/80 py-2.5 pl-3 pr-2 text-xs font-bold text-slate-700 outline-none cursor-pointer"
        >
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.flag} +{c.code}
            </option>
          ))}
        </select>

        {/* Number Input */}
        <div className="relative flex-1 flex items-center">
          <input
            type="tel"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="98765 43210"
            required
            disabled={disabled}
            data-ph-mask="true"
            className="ph-no-capture w-full bg-transparent py-2.5 px-3.5 text-xs font-semibold text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-60"
          />
        </div>
      </div>
      {value.trim() && preview.isValid ? (
        <p className="text-[11px] font-medium text-sky-700">
          Verifying as: <span data-ph-mask="true" className="ph-no-capture font-mono font-bold">{formatPhoneDisplay(preview.e164)}</span>
        </p>
      ) : (
        <p className="text-[11px] text-slate-400">
          {channel === 'whatsapp'
            ? `Enter your WhatsApp-registered mobile number (no need to type +${countryCode} again).`
            : `Enter your Telegram-registered mobile number (no need to type +${countryCode} again).`}
        </p>
      )}
    </div>
  )
}

