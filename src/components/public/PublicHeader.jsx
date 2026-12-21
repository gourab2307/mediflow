import MediFlowBrand from '../MediFlowBrand.jsx'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowRight, Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import ThemeToggle from '../ThemeToggle.jsx'
import PublicBookingLink from './PublicBookingLink.jsx'

const links = [
  { id: 'home', label: 'Home' },
  { id: 'departments', label: 'Departments' },
  { id: 'doctors', label: 'Doctors' },
  { id: 'about', label: 'About' },
  { id: 'contact', label: 'Contact' },
]

export default function PublicHeader() {
  const location = useLocation()
  const reduceMotion = useReducedMotion()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState('home')
  const onDoctorPage = location.pathname === '/doctors'
  const onDepartmentPage = location.pathname === '/departments'
  const onDirectoryPage = onDoctorPage || onDepartmentPage
  const menuButton = useRef(null)
  const menu = useRef(null)
  const wasOpen = useRef(false)
  const header = useRef(null)
  const pending = useRef(null)

  useEffect(() => {
    if (location.pathname !== '/') return undefined
    const targets = links.map(({ id }) => document.getElementById(id)).filter(Boolean)
    const visibleSection = () => {
      if (window.scrollY <= 2) return 'home'
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) return 'contact'
      const threshold = (header.current?.getBoundingClientRect().height ?? 80) + 20
      return targets.filter((target) => target.getBoundingClientRect().top <= threshold).at(-1)?.id ?? 'home'
    }
    const update = () => {
      const target = pending.current && document.getElementById(pending.current.id)
      if (target) {
        const top = target.getBoundingClientRect().top
        const headerHeight = header.current?.getBoundingClientRect().height ?? 80
        const reached = pending.current.id === 'home' ? window.scrollY <= 2
          : pending.current.id === 'contact' && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
            ? true : top >= headerHeight - 24 && top <= headerHeight + 32
        if (!reached && Date.now() - pending.current.started < 1800) return
        pending.current = null
      }
      setActive(visibleSection())
    }
    const followHash = () => {
      let id = ''
      try { id = decodeURIComponent(window.location.hash.slice(1)) } catch { /* Invalid hashes have no matching section. */ }
      if (links.some((link) => link.id === id)) {
        pending.current = { id, started: Date.now() }
        setActive(id)
      } else {
        pending.current = null
        update()
      }
    }
    const interrupt = () => { pending.current = null; update() }
    const onKeyDown = (event) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) interrupt()
    }
    followHash()
    const initialHash = window.location.hash.slice(1)
    const frame = initialHash ? window.requestAnimationFrame(() => {
      const target = document.getElementById(initialHash)
      target?.scrollIntoView({ behavior: 'instant', block: 'start' })
      update()
    }) : null
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('scrollend', interrupt)
    window.addEventListener('hashchange', followHash)
    window.addEventListener('popstate', followHash)
    window.addEventListener('wheel', interrupt, { passive: true })
    window.addEventListener('touchstart', interrupt, { passive: true })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', update)
      window.removeEventListener('scrollend', interrupt)
      window.removeEventListener('hashchange', followHash)
      window.removeEventListener('popstate', followHash)
      window.removeEventListener('wheel', interrupt)
      window.removeEventListener('touchstart', interrupt)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [location.pathname])

  useEffect(() => {
    if (!open) {
      if (wasOpen.current) menuButton.current?.focus()
      wasOpen.current = false
      return undefined
    }
    wasOpen.current = true
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    menu.current?.querySelector('a, button')?.focus()
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false) }
      if (event.key !== 'Tab' || !menu.current) return
      const focusable = [...menu.current.querySelectorAll('a, button')]
      const first = focusable[0]
      const last = focusable.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', onKeyDown) }
  }, [open])

  const navLink = ({ id, label }, mobile = false) => (
    <a key={id} href={onDirectoryPage && id === 'doctors' ? '/doctors' : onDirectoryPage && id === 'departments' ? '/departments' : `/#${id}`} aria-current={onDoctorPage && id === 'doctors' || onDepartmentPage && id === 'departments' ? 'page' : active === id && location.pathname === '/' ? 'location' : undefined}
      onClick={() => { pending.current = { id, started: Date.now() }; setActive(id); setOpen(false) }}
      className={`${mobile ? 'block rounded-xl px-4 py-3' : 'group relative rounded-lg px-2 py-2'} text-sm font-semibold transition-colors hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent ${(onDoctorPage && id === 'doctors') || (onDepartmentPage && id === 'departments') || (active === id && location.pathname === '/') ? 'text-mf-accent' : 'text-mf-muted'}`}>
      {label}
      {!mobile && <span aria-hidden="true" className={`absolute inset-x-2 bottom-1 h-0.5 origin-left rounded-full bg-mf-accent transition-transform duration-200 motion-reduce:transition-none ${(onDoctorPage && id === 'doctors') || (onDepartmentPage && id === 'departments') || (active === id && location.pathname === '/') ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-100 group-focus-visible:scale-x-100'}`} />}
    </a>
  )

  return <header ref={header} className="sticky top-4 z-50 mx-4 overflow-visible rounded-full border border-mf-border/80 bg-mf-navbar/90 shadow-[var(--shadow-md)] backdrop-blur-xl sm:top-5 sm:mx-6 lg:mx-10">
    <nav className="mx-auto flex min-h-16 max-w-[1440px] items-center justify-between gap-2 px-4 sm:min-h-18 sm:px-6 lg:gap-3 lg:px-8" aria-label="Public navigation">
      <Link to="/" onClick={() => { setOpen(false); window.scrollTo({ top: 0, behavior: reduceMotion ? 'instant' : 'smooth' }) }} className="flex shrink-0 items-center gap-2.5 rounded-lg font-bold text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent">
        <MediFlowBrand className="text-xl" />
      </Link>
      <div className="hidden items-center gap-2 lg:flex">{links.map((link) => navLink(link))}</div>
      <div className="hidden items-center gap-2 lg:flex">
        <ThemeToggle />
        <Link to="/auth" className="rounded-xl px-4 py-2.5 text-sm font-semibold text-mf-text hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">Login</Link>
        <PublicBookingLink className="inline-flex items-center gap-2 rounded-xl bg-mf-accent px-4 py-2.5 text-sm font-semibold text-mf-on-accent hover:bg-mf-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent">Book Appointment <ArrowRight size={16} aria-hidden="true" /></PublicBookingLink>
      </div>
      <div className="flex items-center gap-2 lg:hidden"><ThemeToggle /><button ref={menuButton} type="button" aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open} aria-controls="public-mobile-nav" onClick={() => setOpen((value) => !value)} className="flex size-11 items-center justify-center rounded-xl text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent">{open ? <X size={23} /> : <Menu size={23} />}</button></div>
    </nav>
    <AnimatePresence>
      {open && <motion.div id="public-mobile-nav" ref={menu} role="dialog" aria-modal="true" aria-label="Public navigation" initial={reduceMotion ? false : { opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={reduceMotion ? undefined : { opacity: 0, y: -8 }} transition={{ duration: 0.18 }} className="absolute inset-x-0 top-[calc(100%+0.5rem)] max-h-[calc(100dvh-7rem)] overflow-y-auto rounded-3xl border border-mf-border bg-mf-navbar p-4 shadow-[var(--shadow-lg)] lg:hidden">
        <div className="mx-auto max-w-7xl space-y-1">{links.map((link) => navLink(link, true))}<div className="my-3 border-t border-mf-border" /><Link to="/auth" onClick={() => setOpen(false)} className="block rounded-xl px-4 py-3 text-sm font-semibold text-mf-text">Login</Link><PublicBookingLink onClick={() => setOpen(false)} className="block rounded-xl bg-mf-accent px-4 py-3 text-center text-sm font-semibold text-mf-on-accent">Book Appointment / Register</PublicBookingLink></div>
      </motion.div>}
    </AnimatePresence>
  </header>
}
