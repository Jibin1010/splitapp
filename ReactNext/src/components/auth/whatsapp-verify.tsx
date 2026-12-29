'use client'

import * as React from 'react'
import { PhoneVerificationCard, PhoneVerificationSuccessDetails } from '@/components/PhoneVerification'

interface WhatsAppVerifyProps {
  onSuccess?: (phone?: string, details?: PhoneVerificationSuccessDetails) => void
  onRequireGoogleFirst?: () => void
  redirectOnSuccess?: boolean
}

export function WhatsAppVerify({
  onSuccess,
  onRequireGoogleFirst,
  redirectOnSuccess = true,
}: WhatsAppVerifyProps) {
  return (
    <PhoneVerificationCard
      redirectOnSuccess={redirectOnSuccess}
      onRequireGoogleFirst={onRequireGoogleFirst}
      onSuccess={(phone, details) => {
        onSuccess?.(phone, details)
      }}
    />
  )
}
