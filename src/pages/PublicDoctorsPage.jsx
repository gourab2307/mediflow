import { motion, useInView, useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight, RotateCcw, Search, Stethoscope } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import PublicLayout from '../components/public/PublicLayout.jsx'
import PublicFooter from '../components/public/PublicFooter.jsx'
import PublicDoctorCard from '../components/public/PublicDoctorCard.jsx'
import PublicDoctorProfile from '../components/public/PublicDoctorProfile.jsx'
import PublicDirectoryState from '../components/public/PublicDirectoryState.jsx'
import ScrollReveal from '../components/public/ScrollReveal.jsx'
import { getPublicDoctor, getPublicDoctors, getPublicDepartments } from '../components/public/publicApi.js'

const PAGE_SIZE = 9

async function loadDepartments(signal) {
  const data = []
  let page = 1
  let totalPages = 1
  while (page <= totalPages && page <= 100) {
    const result = await getPublicDepartments({ page, limit: 100 }, signal)
    data.push(...result.data)
    totalPages = result.totalPages
    page += 1
  }
  if (totalPages > 100) throw new Error('Department directory is too large to filter. Please retry later.')
  return data
}

export default function PublicDoctorsPage() {
  const hero = useRef(null)
  const heroVisible = useInView(hero, { margin: '100px' })
  const reduceMotion = useReducedMotion()
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const departmentId = searchParams.get('departmentId') ?? ''
  const [availabilityStatus, setAvailabilityStatus] = useState('')
  const [page, setPage] = useState(1)
  const [retryId, setRetryId] = useState(0)
  const [list, setList] = useState({ key: '', status: 'loading', data: [], total: 0, totalPages: 0, error: '' })
  const [departments, setDepartments] = useState({ status: 'loading', data: [], error: '' })
  const [departmentRetry, setDepartmentRetry] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState({ status: 'loading', data: null, error: '' })
  const [detailRetry, setDetailRetry] = useState(0)
  const searchInput = useRef(search)
  const resultsRef = useRef(null)
  const key = [page, debouncedSearch, departmentId, availabilityStatus, retryId].join('|')
  const visibleList = list.key === key && search === debouncedSearch ? list : { status: 'loading', data: [], total: 0, totalPages: 0, error: '' }

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])
  useEffect(() => {
    const controller = new AbortController()
    loadDepartments(controller.signal).then((data) => {
      if (!controller.signal.aborted) setDepartments({ status: 'ready', data, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted) setDepartments({ status: 'error', data: [], error: error.message || 'Unable to load departments.' })
    })
    return () => controller.abort()
  }, [departmentRetry])
  useEffect(() => {
    const controller = new AbortController()
    const requestKey = key
    getPublicDoctors({ page, limit: PAGE_SIZE, search: debouncedSearch, departmentId, availabilityStatus }, controller.signal).then((result) => {
      if (controller.signal.aborted || searchInput.current.trim() !== debouncedSearch) return
      if (result.totalPages > 0 && page > result.totalPages) { setPage(result.totalPages); return }
      setList({ key: requestKey, status: 'ready', data: result.data, total: result.total, totalPages: result.totalPages, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted && searchInput.current.trim() === debouncedSearch) setList({ key: requestKey, status: 'error', data: [], total: 0, totalPages: 0, error: error.message || 'Unable to load doctors.' })
    })
    return () => controller.abort()
  }, [page, debouncedSearch, departmentId, availabilityStatus, retryId, key])
  useEffect(() => {
    if (!selectedId) return undefined
    const controller = new AbortController()
    getPublicDoctor(selectedId, controller.signal).then((data) => {
      if (!controller.signal.aborted) setDetail({ status: 'ready', data, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted) setDetail({ status: 'error', data: null, error: error.message || 'Unable to load doctor profile.' })
    })
    return () => controller.abort()
  }, [selectedId, detailRetry])

  const updateSearch = (value) => { searchInput.current = value; setSearch(value); setPage(1) }
  const openDetail = (id) => { setDetail({ status: 'loading', data: null, error: '' }); setSelectedId(id) }
  const reset = () => { searchInput.current = ''; setSearch(''); setDebouncedSearch(''); setSearchParams({}); setAvailabilityStatus(''); setPage(1) }
  const goPage = (nextPage) => { setPage(nextPage); resultsRef.current?.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'start' }) }
  return <PublicLayout><main className="min-h-screen bg-[#f7fbfa] text-mf-text dark:bg-[#060d15]">
    <section ref={hero} className="relative isolate overflow-hidden px-5 pb-16 pt-16 text-center sm:px-8 sm:pb-20 sm:pt-20"><div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_65%_60%_at_50%_100%,rgba(20,184,166,0.14),transparent_78%)] dark:bg-[radial-gradient(ellipse_65%_60%_at_50%_100%,rgba(32,205,187,0.15),transparent_78%)]" /><motion.div aria-hidden="true" className="pointer-events-none absolute inset-x-[25%] bottom-0 h-40 rounded-full bg-mf-accent/10 blur-3xl" animate={heroVisible && !reduceMotion ? { opacity: [0.45, 0.9, 0.45], scale: [1, 1.07, 1] } : { opacity: 0.45, scale: 1 }} transition={{ duration: heroVisible && !reduceMotion ? 9 : 0.2, repeat: heroVisible && !reduceMotion ? Infinity : 0, ease: 'easeInOut' }} /><ScrollReveal className="relative mx-auto max-w-4xl"><Link to="/#doctors" className="inline-flex items-center gap-2 rounded-lg text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent"><ArrowLeft size={16} aria-hidden="true" />Back to home</Link><p className="mt-8 text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">Public doctor directory</p><h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">Find the right doctor for your care.</h1><p className="mx-auto mt-5 max-w-2xl leading-8 text-mf-muted">Explore active professional profiles. An Available status means the doctor accepts new bookings; it does not guarantee an open appointment slot.</p></ScrollReveal></section>
    <section ref={resultsRef} aria-labelledby="doctor-results-heading" className="mx-auto max-w-7xl scroll-mt-20 px-5 pb-24 sm:px-8">
      <div className="rounded-3xl border border-mf-border bg-mf-surface/85 p-5 shadow-[var(--shadow-sm)] backdrop-blur-lg sm:p-6"><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,.9fr)_auto] xl:items-end"><label className="block min-w-0 text-sm font-semibold">Search name or specialization<div className="relative mt-2"><Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mf-muted" /><input type="search" value={search} maxLength={80} onChange={(event) => updateSearch(event.target.value)} placeholder="Search doctors" className="min-h-11 w-full rounded-xl border border-mf-border bg-mf-page pl-10 pr-3 text-mf-text outline-none placeholder:text-mf-muted focus:border-mf-accent-line focus:ring-2 focus:ring-mf-accent/20" /></div></label><label className="block min-w-0 text-sm font-semibold">Department<select value={departmentId} disabled={departments.status !== 'ready'} onChange={(event) => { setSearchParams(event.target.value ? { departmentId: event.target.value } : {}); setPage(1) }} className="mt-2 min-h-11 w-full rounded-xl border border-mf-border bg-mf-page px-3 text-mf-text outline-none focus:border-mf-accent-line focus:ring-2 focus:ring-mf-accent/20"><option value="">All departments</option>{departmentId && !departments.data.some((item) => item.id === departmentId) && <option value={departmentId}>Selected department</option>}{departments.data.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="block min-w-0 text-sm font-semibold">Booking status<select value={availabilityStatus} onChange={(event) => { setAvailabilityStatus(event.target.value); setPage(1) }} className="mt-2 min-h-11 w-full rounded-xl border border-mf-border bg-mf-page px-3 text-mf-text outline-none focus:border-mf-accent-line focus:ring-2 focus:ring-mf-accent/20"><option value="">All statuses</option><option value="Available">Available</option><option value="Unavailable">Unavailable</option></select></label><button type="button" onClick={reset} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-mf-border px-4 text-sm font-semibold text-mf-text hover:border-mf-accent-line hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent"><RotateCcw size={16} aria-hidden="true" />Reset</button></div>{departments.status === 'error' && <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-mf-muted">Department filter is unavailable. {departments.error}<button type="button" onClick={() => { setDepartments({ status: 'loading', data: [], error: '' }); setDepartmentRetry((value) => value + 1) }} className="font-semibold text-mf-accent underline">Retry departments</button></div>}</div>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-mf-accent">Results</p><h2 id="doctor-results-heading" className="mt-1 text-2xl font-bold">Doctors</h2></div>{visibleList.status === 'ready' && <p aria-live="polite" className="text-sm text-mf-muted">{visibleList.total} {visibleList.total === 1 ? 'doctor' : 'doctors'} found</p>}</div>
      <PublicDirectoryState state={visibleList} onRetry={() => setRetryId((value) => value + 1)} kind="doctors" />
      {visibleList.status === 'ready' && visibleList.data.length > 0 && <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{visibleList.data.map((doctor, index) => <ScrollReveal key={doctor.id} delay={Math.min(index, 3) * 0.05}><PublicDoctorCard doctor={doctor} onOpen={openDetail} /></ScrollReveal>)}</div>}
      {visibleList.status === 'ready' && visibleList.totalPages > 1 && <nav aria-label="Doctor results pages" className="mt-8 flex items-center justify-center gap-4"><button type="button" disabled={page <= 1} onClick={() => goPage(page - 1)} className="min-h-11 rounded-xl border border-mf-border px-4 font-semibold text-mf-text disabled:opacity-50">Previous</button><span className="text-sm text-mf-muted">Page {page} of {visibleList.totalPages}</span><button type="button" disabled={page >= visibleList.totalPages} onClick={() => goPage(page + 1)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-mf-border px-4 font-semibold text-mf-text disabled:opacity-50">Next <ArrowRight size={16} aria-hidden="true" /></button></nav>}
      <p className="mt-8 flex items-center gap-2 text-sm text-mf-muted"><Stethoscope size={17} className="shrink-0 text-mf-accent" aria-hidden="true" />Open appointment slots are checked after patient sign-in.</p>
    </section>
  </main><PublicFooter />{selectedId && <PublicDoctorProfile detail={detail} onClose={() => setSelectedId(null)} onRetry={() => { setDetail({ status: 'loading', data: null, error: '' }); setDetailRetry((value) => value + 1) }} />}</PublicLayout>
}
