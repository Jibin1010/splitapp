'use client'

import * as React from 'react'
import Link from 'next/link'
import {
  FileText,
  History,
  LayoutGrid,
  LogOut,
  Menu,
  Receipt,
  Settings,
  Sparkles,
  Split,
  User,
  Users,
  X,
} from 'lucide-react'
import { useBillStore } from '@/lib/store'
import { getStoredUser, logout, AuthUser } from '@/lib/auth'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'SplitLedger'

interface SidebarNavProps {
  activeNav?: 'overview' | 'bill' | 'profile'
  onSelectOverview?: () => void
  onEnterBillView?: () => void
  onOpenHistory: () => void
  onOpenSettings: () => void
  onOpenVision?: () => void
  onOpenBills?: () => void
  onNavigate?: () => void
}

interface NavItemProps {
  icon: React.ReactNode
  iconBgColor?: string
  iconColor?: string
  label: string
  active?: boolean
  badge?: React.ReactNode
  onClick?: () => void
  href?: string
  to?: string
}

function NavItem({
  icon,
  iconBgColor,
  iconColor,
  label,
  active,
  badge,
  onClick,
  href,
  to,
}: NavItemProps) {
  const content = (
    <>
      {active ? (
        <span className="flex size-5 items-center justify-center text-white shrink-0">
          {icon}
        </span>
      ) : (
        <span
          className={cn(
            'flex size-10 items-center justify-center rounded-[14px] shrink-0 transition-transform duration-200 group-hover:scale-105',
            iconBgColor || 'bg-slate-100',
            iconColor || 'text-slate-700'
          )}
        >
          {icon}
        </span>
      )}
      <span
        className={cn(
          'text-[14px] tracking-tight',
          active ? 'font-semibold text-white' : 'font-medium text-slate-700 group-hover:text-slate-950'
        )}
      >
        {label}
      </span>
      {badge && <div className="ml-auto flex items-center">{badge}</div>}
    </>
  )

  const baseClasses = cn(
    'flex items-center gap-3.5 transition-all text-left w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/40 select-none',
    active
      ? 'rounded-2xl px-4 py-3 bg-[#18181b] text-white shadow-xs hover:bg-black font-semibold'
      : 'rounded-2xl px-2 py-1 text-slate-700 hover:bg-slate-100/70 group'
  )

  if (to) {
    return (
      <Link href={to} onClick={onClick} className={baseClasses}>
        {content}
      </Link>
    )
  }
  if (href) {
    return (
      <a href={href} onClick={onClick} className={baseClasses}>
        {content}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} className={baseClasses}>
      {content}
    </button>
  )
}

function SidebarNav({
  activeNav = 'overview',
  onSelectOverview,
  onEnterBillView,
  onOpenHistory,
  onOpenSettings,
  onOpenVision,
  onOpenBills,
  onNavigate,
}: SidebarNavProps) {
  const { state, startNewBill } = useBillStore()
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  const [confirmLogoutOpen, setConfirmLogoutOpen] = React.useState(false)
  const [user, setUser] = React.useState<AuthUser | null>(null)

  React.useEffect(() => {
    setUser(getStoredUser())
    const syncUser = () => setUser(getStoredUser())
    window.addEventListener('splitledger:user-updated', syncUser)
    window.addEventListener('storage', syncUser)
    return () => {
      window.removeEventListener('splitledger:user-updated', syncUser)
      window.removeEventListener('storage', syncUser)
    }
  }, [])

  const hasContent = state.bill.items.length > 0 || state.bill.people.length > 0

  const handleNewSplit = () => {
    onNavigate?.()
    if (hasContent) {
      setConfirmOpen(true)
    } else {
      startNewBill()
      onEnterBillView?.()
    }
  }

  return (
    <>
      <div className="flex flex-col gap-1.5">
        {/* Overview */}
        {activeNav === 'profile' ? (
          <NavItem
            icon={<LayoutGrid className="size-5" />}
            iconBgColor="bg-[#F1F3F5]"
            iconColor="text-slate-700"
            label="Overview"
            to="/split"
            onClick={onNavigate}
          />
        ) : (
          <NavItem
            icon={<LayoutGrid className="size-5" />}
            label="Overview"
            active={activeNav === 'overview'}
            iconBgColor="bg-[#F1F3F5]"
            iconColor="text-slate-700"
            onClick={() => {
              onNavigate?.()
              onSelectOverview?.()
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          />
        )}

        {/* New Split */}
        <NavItem
          icon={<FileText className="size-5" />}
          iconBgColor="bg-[#EAF2FE]"
          iconColor="text-[#2563EB]"
          label="New Split"
          to={activeNav === 'profile' ? '/split' : undefined}
          onClick={activeNav === 'profile' ? onNavigate : handleNewSplit}
        />

        {/* Bills */}
        {onOpenBills && (
          <NavItem
            icon={<Receipt className="size-5" />}
            iconBgColor="bg-[#FEF3E2]"
            iconColor="text-[#EA580C]"
            label="Bills"
            active={activeNav === 'bill'}
            onClick={() => {
              onNavigate?.()
              onOpenBills()
            }}
          />
        )}

        {/* AI Vision & Bills */}
        {onOpenVision && (
          <NavItem
            icon={<Sparkles className="size-5" />}
            iconBgColor="bg-[#F3E8FF]"
            iconColor="text-[#9333EA]"
            label="AI Vision & Bills"
            badge={
              <span className="rounded-full bg-[#4F46E5] px-2 py-0.5 text-[10px] font-bold text-white shadow-2xs">
                AI
              </span>
            }
            onClick={() => {
              onNavigate?.()
              onOpenVision()
            }}
          />
        )}

        {/* Participants & Split */}
        <NavItem
          icon={<Users className="size-5" />}
          iconBgColor="bg-[#E6F8EF]"
          iconColor="text-[#10B981]"
          label="Participants & Split"
          to={activeNav === 'profile' ? '/split#split-breakdown' : undefined}
          href={activeNav === 'bill' ? '#split-breakdown' : undefined}
          onClick={() => {
            onNavigate?.()
            if (activeNav === 'overview') {
              onEnterBillView?.()
              setTimeout(() => {
                document.getElementById('split-breakdown')?.scrollIntoView({ behavior: 'smooth' })
              }, 80)
            }
          }}
        />

        {/* History */}
        <NavItem
          icon={<History className="size-5" />}
          iconBgColor="bg-[#E0F2FE]"
          iconColor="text-[#0284C7]"
          label="History"
          onClick={() => {
            onNavigate?.()
            onOpenHistory()
          }}
        />

        {/* ACCOUNT Section */}
        <div className="mt-3.5 mb-1 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400 font-sans">
          Account
        </div>

        {/* Profile */}
        <NavItem
          icon={<User className="size-5" />}
          iconBgColor="bg-[#EEF2FF]"
          iconColor="text-[#4F46E5]"
          label="Profile"
          to="/profile"
          active={activeNav === 'profile'}
          onClick={onNavigate}
        />

        {/* Settings */}
        <NavItem
          icon={<Settings className="size-5" />}
          iconBgColor="bg-[#F5F3FF]"
          iconColor="text-[#7C3AED]"
          label="Settings"
          onClick={() => {
            onNavigate?.()
            onOpenSettings()
          }}
        />

        {/* Log Out */}
        <button
          type="button"
          onClick={() => {
            onNavigate?.()
            setConfirmLogoutOpen(true)
          }}
          className="mt-2.5 flex w-full items-center gap-3 rounded-2xl border border-[#FFE4E6] bg-[#FFF1F2] px-4 py-3 text-left text-[14px] font-semibold text-[#EF4444] transition-colors hover:bg-[#FEE2E2] hover:border-[#FECDD3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 cursor-pointer"
        >
          <LogOut className="size-5 text-[#EF4444] stroke-[2.2] shrink-0" />
          <span>Log Out</span>
        </button>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Start a new split?</DialogTitle>
            <DialogDescription>
              This clears the current bill and starts a fresh one. If you want to keep this bill, use “Save Draft”
              first — it will stay in History.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false)
                startNewBill()
                onEnterBillView?.()
              }}
            >
              Start new split
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmLogoutOpen} onOpenChange={setConfirmLogoutOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LogOut className="size-5 text-rose-600" />
              Sign out?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground pt-1">
              Are you sure you want to sign out of <strong>{user?.name || user?.email || 'your account'}</strong> on this device?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={async () => {
                await logout()
                window.location.href = '/login'
              }}
            >
              Log Out
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function Logo() {
  return (
    <Link
      href="/"
      className="flex items-center gap-3 rounded-2xl px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/40 hover:opacity-90 transition-opacity"
      aria-label={`${APP_NAME} — back to home`}
    >
      <span className="flex size-11 items-center justify-center rounded-2xl bg-[#09090b] text-white shadow-xs">
        <Split className="size-5.5 text-white stroke-[2.4]" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block text-[17px] font-extrabold tracking-tight text-slate-900 font-sans">{APP_NAME}</span>
        <span className="block text-xs font-normal text-slate-400">Split bills fairly</span>
      </span>
    </Link>
  )
}

/** Fixed sidebar for desktop (lg and up). */
export function Sidebar({
  activeNav = 'overview',
  onSelectOverview,
  onEnterBillView,
  onOpenHistory,
  onOpenSettings,
  onOpenVision,
  onOpenBills,
}: SidebarNavProps) {
  return (
    <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-slate-200/80 bg-white/95 backdrop-blur-md p-4 lg:flex overflow-hidden">
      {/* Top right botanical leaf accent peeking into sidebar */}
      <img
        src="/images/production/sidebar-leaf-top.png"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -top-1 -right-1 z-0 w-16 h-auto object-contain select-none opacity-90"
      />

      <div className="relative z-10">
        <Logo />
      </div>

      <nav className="mt-4 flex flex-1 flex-col overflow-y-auto no-scrollbar relative z-10" aria-label="Main navigation">
        <SidebarNav
          activeNav={activeNav}
          onSelectOverview={onSelectOverview}
          onEnterBillView={onEnterBillView}
          onOpenHistory={onOpenHistory}
          onOpenSettings={onOpenSettings}
          onOpenVision={onOpenVision}
          onOpenBills={onOpenBills}
        />
      </nav>

      {/* Decorative Botanical Beautifier — Sidebar Lower Left */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-6 -left-6 z-0 select-none overflow-hidden w-48 opacity-85 transition-opacity"
      >
        <img
          src="/images/production/beautifier-left.png"
          alt=""
          className="w-full h-auto object-contain drop-shadow-sm"
        />
      </div>
    </aside>
  )
}

/** Hamburger-driven drawer navigation for mobile. */
export function MobileNav({
  activeNav = 'overview',
  onSelectOverview,
  onEnterBillView,
  onOpenHistory,
  onOpenSettings,
  onOpenVision,
  onOpenBills,
}: SidebarNavProps) {
  const [open, setOpen] = React.useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation menu">
          <Menu />
        </Button>
      </DialogTrigger>
      <DialogContent
        className="left-2 top-2 max-w-xs -translate-x-0 -translate-y-0 origin-top-left sm:left-2 sm:top-2 p-4 overflow-hidden"
        hideClose
      >
        {/* Top right botanical leaf accent */}
        <img
          src="/images/production/sidebar-leaf-top.png"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute -top-1 -right-1 z-0 w-16 h-auto object-contain select-none opacity-90"
        />

        <div className="relative z-10 flex items-center justify-between">
          <Logo />
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label="Close navigation menu" className="rounded-xl">
              <X />
            </Button>
          </DialogClose>
        </div>
        <nav className="mt-3 flex flex-1 flex-col relative z-10" aria-label="Mobile navigation">
          <SidebarNav
            activeNav={activeNav}
            onSelectOverview={() => {
              setOpen(false)
              onSelectOverview?.()
            }}
            onEnterBillView={() => {
              setOpen(false)
              onEnterBillView?.()
            }}
            onOpenHistory={() => {
              setOpen(false)
              onOpenHistory()
            }}
            onOpenSettings={() => {
              setOpen(false)
              onOpenSettings()
            }}
            onOpenVision={() => {
              setOpen(false)
              onOpenVision?.()
            }}
            onOpenBills={() => {
              setOpen(false)
              onOpenBills?.()
            }}
            onNavigate={() => setOpen(false)}
          />
        </nav>

        {/* Decorative Botanical Beautifier — Mobile Lower Left */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-6 -left-6 z-0 select-none overflow-hidden w-44 opacity-80"
        >
          <img
            src="/images/production/beautifier-left.png"
            alt=""
            className="w-full h-auto object-contain drop-shadow-sm"
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
