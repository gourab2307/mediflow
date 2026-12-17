import { Plus, Trash2 } from 'lucide-react';
import { Button, Field } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { prescriptionFields } from './doctorConsultationsApi.js';

const labels = { medicineName: 'Medicine name', dosage: 'Dosage', frequency: 'Frequency',
  duration: 'Duration', route: 'Route', instructions: 'Instructions' };
const blank = () => Object.fromEntries(Object.keys(prescriptionFields).map((field) => [field, '']));

export default function PrescriptionEditor({ prescriptions, disabled, onChange }) {
  const update = (index, field, value) => onChange(prescriptions.map((item, itemIndex) =>
    itemIndex === index ? { ...item, [field]: value } : item));
  return <section aria-label="Prescription editor" className="space-y-3 border-t border-mf-border pt-5">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="font-semibold">Prescriptions</h4>
      <p className="mt-1 text-xs text-mf-muted">Optional for a draft. Complete medicine, dosage, frequency and duration before finalization.</p></div>
      {!disabled && <Button type="button" disabled={prescriptions.length >= 30} onClick={() => onChange([...prescriptions, blank()])}>
        <Plus size={16} aria-hidden="true" />Add medicine</Button>}</div>
    {!prescriptions.length && <p className="rounded-xl border border-dashed border-mf-border bg-mf-soft p-3 text-sm text-mf-muted">No medicines added.</p>}
    <div className="space-y-3">{prescriptions.map((item, index) => <fieldset key={index} disabled={disabled}
      className="min-w-0 rounded-2xl border border-mf-border bg-mf-soft p-3 shadow-sm sm:p-4">
      <legend className="px-2 text-sm font-bold text-mf-accent">Medicine {index + 1}</legend>
      <div className="grid gap-3 sm:grid-cols-2">{Object.entries(prescriptionFields).map(([field, limit]) =>
        <Field key={field} label={`${labels[field]}${['medicineName', 'dosage', 'frequency', 'duration'].includes(field) ? ' *' : ''}`}>
          {field === 'instructions' ? <textarea rows={2} maxLength={limit} value={item[field]} onChange={(event) => update(index, field, event.target.value)}
            className={inputClass + ' resize-y'} /> : <input type="text" maxLength={limit} value={item[field]}
            onChange={(event) => update(index, field, event.target.value)} className={inputClass} />}</Field>)}</div>
      {!disabled && <button type="button" onClick={() => onChange(prescriptions.filter((_, itemIndex) => itemIndex !== index))}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-mf-danger hover:bg-mf-danger-soft focus-visible:outline-2 focus-visible:outline-mf-accent"
        aria-label={`Remove medicine ${index + 1}`}><Trash2 size={15} aria-hidden="true" />Remove</button>}
    </fieldset>)}</div>
    <p className="text-xs text-mf-muted">{prescriptions.length} of 30 medicine entries</p>
  </section>;
}
