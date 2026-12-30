'use client'

import * as React from 'react'
import { PhoneVerificationCard, PhoneVerificationSuccessDetails } from '@/components/PhoneVerification'

interface WhatsAppVerifyProps {
  onSuccess?: (phone?: string, details?: PhoneVerificationSuccessDetails) => void
  onRequireGoogleFirst?: () => void
  redirectOnSuccess?: boolean
  mode?: 'login' | 'link'
}

export function WhatsAppVerify({
  onSuccess,
  onRequireGoogleFirst,
  redirectOnSuccess = true,
  mode = 'login',
}: WhatsAppVerifyProps) {
  return (
    <PhoneVerificationCard
      redirectOnSuccess={redirectOnSuccess}
      mode={mode}
      showNameInput={mode !== 'login'}
      onRequireGoogleFirst={onRequireGoogleFirst}
      onSuccess={(phone, details) => {
        onSuccess?.(phone, details)
      }}
    />
  )
}
