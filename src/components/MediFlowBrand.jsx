export default function MediFlowBrand({ compact = false, markClassName = 'h-10 w-10', className = '' }) {
  return <span className={'inline-flex min-w-0 items-center gap-2.5 text-mf-text ' + className}>
    <img src="/mediflow-mark.png" alt="" aria-hidden="true" className={'shrink-0 object-contain ' + markClassName} />
    {!compact && <span className="truncate font-bold tracking-tight">MediFlow</span>}
  </span>
}
