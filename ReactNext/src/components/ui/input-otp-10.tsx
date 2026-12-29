"use client";

import { useState, useEffect, useRef, useContext } from "react";
import { REGEXP_ONLY_DIGITS, OTPInput, OTPInputContext } from "input-otp";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "motion/react";

const SPRING_TRANSITION = {
  type: "spring",
  stiffness: 450,
  damping: 28,
} as const;

const WAVE_BARS = [
  { min: 6, max: 14, delay: 0 },
  { min: 10, max: 22, delay: 0.12 },
  { min: 8, max: 26, delay: 0.24 },
  { min: 10, max: 20, delay: 0.36 },
  { min: 5, max: 12, delay: 0.48 },
];

export const CustomOTPSlot = ({
  index,
  isSuccess,
}: {
  index: number;
  isSuccess: boolean;
}) => {
  const inputOTPContext = useContext(OTPInputContext);
  const { char, hasFakeCaret, isActive } = inputOTPContext?.slots[index] ?? {};

  const [pulseKey, setPulseKey] = useState(0);
  const prevCharRef = useRef(char);

  useEffect(() => {
    if (char && char !== prevCharRef.current) {
      setPulseKey((prev) => prev + 1);
    }
    prevCharRef.current = char;
  }, [char]);

  return (
    <div
      className={cn(
        "relative flex h-14 w-11 sm:h-15 sm:w-13 items-center justify-center rounded-2xl border transition-all duration-300 font-mono text-2xl font-bold select-none",
        isActive
          ? "border-2 border-[#22c55e] bg-white text-slate-900 shadow-[0_0_0_4px_rgba(34,197,94,0.16),0_6px_16px_-4px_rgba(34,197,94,0.22)]"
          : isSuccess
            ? "border-[#86efac] bg-gradient-to-b from-white to-[#ecfdf5] text-emerald-950 shadow-[0_4px_14px_-4px_rgba(16,185,129,0.2)]"
            : char
              ? "border-[#bbf7d0] bg-gradient-to-b from-white to-[#f0fdf4] text-emerald-950 shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)]"
              : "border-emerald-200/60 bg-gradient-to-b from-white/95 to-[#f0fdf4]/70 text-slate-500 shadow-[0_4px_12px_-4px_rgba(15,23,42,0.06)] hover:border-emerald-300"
      )}
    >
      <AnimatePresence mode="popLayout">
        {char ? (
          <motion.span
            key={`char-${char}`}
            initial={{ opacity: 0, scale: 0.5, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.7, y: -6 }}
            transition={SPRING_TRANSITION}
            className="absolute font-mono text-2xl font-bold text-[#0f3d2e]"
          >
            {char}
          </motion.span>
        ) : null}
      </AnimatePresence>
      <AnimatePresence>
        {pulseKey > 0 && (
          <motion.div
            key={pulseKey}
            className="absolute inset-0 rounded-2xl border-2 border-[#22c55e] pointer-events-none"
            initial={{ opacity: 0.85, scale: 0.9, filter: "blur(0px)" }}
            animate={{ opacity: 0, scale: 1.45, filter: "blur(2px)" }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4, ease: "easeOut" }}
          />
        )}
      </AnimatePresence>
      {hasFakeCaret && !isSuccess && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <motion.div
            className="bg-slate-900 h-6 w-0.5 rounded-full"
            animate={{ opacity: [1, 0, 1] }}
            transition={{
              repeat: Infinity,
              duration: 1,
              ease: "easeInOut",
            }}
          />
        </div>
      )}
    </div>
  );
};

export interface InputOtp10Props {
  value?: string;
  onChange?: (value: string) => void;
  isSuccess?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
}

export default function InputOtp10({
  value: controlledValue,
  onChange: controlledOnChange,
  isSuccess: controlledSuccess,
  disabled = false,
  autoFocus = true,
  className,
}: InputOtp10Props) {
  const [internalValue, setInternalValue] = useState("");
  const value = controlledValue !== undefined ? controlledValue : internalValue;
  const setValue = controlledOnChange ?? setInternalValue;

  const isSuccess =
    controlledSuccess !== undefined ? controlledSuccess : value.length === 6;

  return (
    <div
      data-ph-mask="true"
      className={cn("ph-no-capture w-full flex flex-col items-center gap-4 select-none", className)}
    >
      <div className="w-full flex justify-center">
        <OTPInput
          maxLength={6}
          value={value}
          onChange={setValue}
          pattern={REGEXP_ONLY_DIGITS}
          disabled={disabled}
          autoFocus={autoFocus}
          containerClassName="group flex items-center justify-center gap-2 sm:gap-3"
        >
          <div className="flex items-center gap-2 sm:gap-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <CustomOTPSlot key={idx} index={idx} isSuccess={isSuccess} />
            ))}
          </div>
        </OTPInput>
      </div>

      {/* Animated Equalizer + Status Pill */}
      <div className="flex items-center justify-center gap-3">
        <div className="flex items-center gap-[3px] h-7" aria-hidden="true">
          {WAVE_BARS.map((bar, i) => (
            <motion.span
              key={i}
              className={cn(
                "w-[3px] rounded-full",
                isSuccess ? "bg-emerald-500" : "bg-[#22c55e]"
              )}
              animate={{
                height: isSuccess
                  ? [bar.max * 0.7, bar.max * 0.9, bar.max * 0.7]
                  : [bar.min, bar.max, bar.min],
              }}
              transition={{
                repeat: Infinity,
                duration: isSuccess ? 1.8 : 1.15,
                delay: bar.delay,
                ease: "easeInOut",
              }}
            />
          ))}
        </div>

        <div className="rounded-full border border-slate-200/80 bg-slate-100/80 px-4 py-1.5 shadow-2xs">
          <span className="text-[11px] font-mono font-medium text-slate-600 uppercase tracking-[0.16em]">
            {value.length === 0
              ? "Awaiting key signature..."
              : value.length < 6
                ? `Entering signature: ${value.length} / 6`
                : "Signature matching complete"}
          </span>
        </div>
      </div>
    </div>
  );
}
