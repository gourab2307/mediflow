import MediFlowBrand from '../MediFlowBrand.jsx'
import { ArrowUp, Mail } from 'lucide-react'
import GitHubMark from './GitHubMark.jsx'

const links = [
  { label: 'Home', href: '/#home' },
  { label: 'Departments', href: '/departments' },
  { label: 'Doctors', href: '/doctors' },
  { label: 'About', href: '/#about' },
  { label: 'Contact', href: '/#contact' },
]

export default function PublicFooter() {
  return <footer className="border-t border-mf-border bg-mf-surface text-mf-text"><div className="mx-auto grid max-w-7xl gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1fr_1fr] lg:grid-cols-[1fr_1.2fr_1fr]"><div><a href="/#home" className="inline-flex items-center gap-2 rounded-lg text-lg font-bold focus-visible:outline-2 focus-visible:outline-mf-accent"><MediFlowBrand markClassName="h-9 w-9" /></a><p className="mt-4 max-w-xs text-sm leading-6 text-mf-muted">A connected healthcare workflow experience for patients, doctors, and hospital administrators.</p></div><nav aria-label="Footer navigation"><h2 className="text-xs font-bold uppercase tracking-[0.18em] text-mf-muted">Explore</h2><div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 text-sm">{links.map(({ label, href }) => <a key={href} href={href} className="w-fit font-medium text-mf-text hover:text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">{label}</a>)}</div></nav><div><h2 className="text-xs font-bold uppercase tracking-[0.18em] text-mf-muted">Developer</h2><p className="mt-4 text-sm font-semibold">Designed &amp; Developed by Gourab Taran</p><div className="mt-3 flex flex-wrap gap-3"><a href="mailto:gourabtaran2005@gmail.com" aria-label="Email Gourab Taran" className="flex size-10 items-center justify-center rounded-xl border border-mf-border text-mf-accent hover:border-mf-accent-line hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><Mail size={18} aria-hidden="true" /></a><a href="https://github.com/gourab2307" target="_blank" rel="noopener noreferrer" aria-label="Gourab Taran on GitHub" className="flex size-10 items-center justify-center rounded-xl border border-mf-border text-mf-accent hover:border-mf-accent-line hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><GitHubMark size={18} aria-hidden="true" /></a></div></div></div><div className="border-t border-mf-border"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-5 text-xs text-mf-muted sm:px-8"><p>© {new Date().getFullYear()} MediFlow</p><a href="/#home" className="inline-flex items-center gap-2 rounded-lg font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Back to top <ArrowUp size={15} aria-hidden="true" /></a></div></div></footer>
}
