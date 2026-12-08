import { useCallback, useId, useState } from 'react';
import { Button, InlineError, Modal, modalActions } from '../billing/BillingUi.jsx';
import { inputClass, useBillingAction } from '../billing/billingApi.js';
import { DetailsGrid, FieldError, ReadState } from './InventoryUi.jsx';
import RecordPicker from './InventoryRecordPicker.jsx';
import ReceiptFields from './InventoryReceiveStockDialog.jsx';
import PhysicalFields from './InventoryPhysicalStockFields.jsx';
import IssueFields from './InventoryIssueStockDialog.jsx';
import { useInventoryRead } from './inventoryApi.js';
import { quantity, recordedTime, valueLabel } from './inventoryFormat.js';
import { emptyStockForm, preparePhysicalStock, prepareStock, stockTextLimits } from './inventoryStockForm.js';
import { executeStockOperation } from './inventoryStockRecovery.js';

const persistenceNote = 'Recovery uses this browser’s storage for your administrator account. It survives reloads and sign-out here. Clearing browser data or switching browsers or devices can remove access to this saved request.';

export default function InventoryStockDialog({ action, preselected, request, adminId, recovery, refreshRecovery,
  onClose, onConfirmed, onRecheck, fallback, canCoordinate }) {
  const [selection, setSelection] = useState(preselected ?? null);
  const [supplier, setSupplier] = useState(null);
  const [form, setForm] = useState({ ...emptyStockForm, direction: '' });
  const [revision, setRevision] = useState(0);
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [keepRecovery, setKeepRecovery] = useState(false);
  const { busy, run } = useBillingAction();
  const id = useId();
  const pending = recovery.pending;
  const recording = action !== 'recovery';
  const recovering = action === 'recovery' || keepRecovery || Boolean(pending && !busy);
  const saved = recovering && pending ? JSON.parse(pending.payload) : null;
  const type = recovering && pending ? pending.type : ({ receive: 'Receipt', issue: 'Issue', adjust: 'Adjustment', dispose: 'Disposal' })[action];
  const physical = type === 'Adjustment' || type === 'Disposal';
  const receipt = type === 'Receipt';
  const targetId = saved ? String(physical ? saved.batchId : saved.itemId) : selection?._id;
  const loadItem = useCallback((signal) => request(physical ? 'batch' : 'item', { identifier: targetId, signal }), [request, targetId, physical]);
  const detail = useInventoryRead(loadItem, targetId, revision, Boolean(targetId));
  const batch = physical ? detail.value?.data : null;
  const item = physical ? batch?.item : detail.value?.data;
  const refreshAvailability = () => setRevision((value) => value + 1);
  const storageProblem = recovery.storageError || (!adminId ? 'Sign in as an administrator to record stock.' : '');
  const locked = Boolean(storageProblem || !canCoordinate);
  const title = recovering ? 'Verify saved stock operation' : physical ? type === 'Adjustment' ? 'Adjust stock' : 'Dispose of stock' : receipt ? 'Receive stock' : 'Issue stock';

  function change(key, value) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
  }

  function field(key, label, options = {}) {
    const { multiline, required, ...rest } = options;
    const input = {
      ...rest, id: id + '-' + key, name: key, className: inputClass, value: form[key], required,
      'aria-invalid': errors[key] ? true : undefined,
      'aria-describedby': errors[key] ? id + '-' + key + '-error' : undefined,
      onChange: (event) => change(key, event.target.value),
    };
    return (
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={input.id} className="text-sm font-medium">{label}{required && ' *'}</label>
        {multiline ? <textarea {...input} rows={3} /> : <input {...input} />}
        <FieldError id={id + '-' + key + '-error'}>{errors[key]}</FieldError>
      </div>
    );
  }

  function submit(event) {
    event.preventDefault();
    if (locked || busy || (!pending && (recovering || !recording || Boolean(targetId && (detail.loading || detail.error))))) return;
    if (!pending) {
      const prepared = physical ? preparePhysicalStock(type, form, batch) : prepareStock(type, form, item, supplier);
      setErrors(prepared.errors);
      const first = Object.keys(prepared.errors)[0];
      if (first) {
        (event.currentTarget.elements.namedItem(first) ?? event.currentTarget.querySelector('[role="alert"]'))?.focus({ preventScroll: true });
        return;
      }
    }

    run(async (signal) => {
      setProblem(null);
      try {
        const outcome = await executeStockOperation({
          adminId, type, retry: pending, signal, onPersist: refreshRecovery,
          prepare: pending ? undefined : async () => {
            const latest = (await loadItem(signal)).data;
            if (signal.aborted) return null;
            const checked = physical ? preparePhysicalStock(type, form, latest) : prepareStock(type, form, latest, supplier);
            if (Object.keys(checked.errors).length || (physical ? latest.onHandQuantity !== batch.onHandQuantity || latest.unitCostPaise !== batch.unitCostPaise || latest.availability !== batch.availability :
              latest.stockUnit !== item.stockUnit || latest.tracksExpiry !== item.tracksExpiry)) {
              setErrors(checked.errors);
              setProblem({ message: 'The item changed. Review its refreshed stock and configuration before submitting.' });
              refreshAvailability();
              return null;
            }
            return checked.body;
          },
          send: (resource, serializedBody) => request(resource, { serializedBody, signal }),
        });
        if (signal.aborted) return;
        refreshRecovery();
        if (outcome.state === 'confirmed') {
          onConfirmed({ response: outcome.response, cleared: outcome.cleared, item });
        } else if (outcome.state === 'pending') {
          setKeepRecovery(true);
          setProblem({ message: 'The stock outcome is unresolved. Keep this saved request for verification.' });
          onRecheck();
        } else if (outcome.state === 'rejected') {
          setProblem(outcome.error);
          refreshAvailability();
          onRecheck();
        }
      } catch (failure) {
        if (signal.aborted) return;
        refreshRecovery();
        setProblem({ message: failure.message });
      }
    });
  }

  const conflict = problem?.stockDetails;
  return (
    <Modal title={title} busy={busy} onClose={onClose} fallback={fallback}>
      {storageProblem && <InlineError onRetry={refreshRecovery}>{storageProblem}</InlineError>}
      {!canCoordinate && <InlineError>This browser cannot coordinate stock writes across tabs. Use a browser with Web Locks to record or retry stock.</InlineError>}
      {problem && <InlineError>{problem.message}
        {conflict?.requestedQuantity !== undefined && <span className="block">
          Requested {quantity(conflict.requestedQuantity, item?.stockUnit)} · {conflict.availableWithinLimit !== undefined ?
            'Available within ' + conflict.maxBatches + ' batches: ' + quantity(conflict.availableWithinLimit, item?.stockUnit) :
            'Available: ' + quantity(conflict.availableQuantity ?? conflict.onHandQuantity, item?.stockUnit)}
        </span>}
      </InlineError>}
      <form onSubmit={submit} noValidate className="space-y-4">
        {recovering ? (
          saved ? (
            <>
              <div className="rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">
                <p className="font-semibold">Stock confirmation pending</p>
                <p className="mt-1">Retry sends the exact saved request with its original key. The server returns the prior result if recorded or tries to record it if it has not been applied.</p>
              </div>
              <DetailsGrid fields={[
                ['Operation', pending.type], ['Item', item?.name ?? saved.itemId ?? saved.batchId], ['Quantity', quantity(saved.quantity, item?.stockUnit)],
                ...(receipt ? [['Saved unit acquisition cost', valueLabel(saved.unitCostPaise)], ['Supplier ID', saved.supplierId]] :
                  saved.departmentId ? [['Department ID', saved.departmentId]] : []),
                ...(saved.direction ? [['Direction', saved.direction]] : []), ['Reason', saved.reason], ['Saved', recordedTime(pending.savedAt)],
              ]} />
            </>
          ) : <p className="text-sm text-mf-muted">{storageProblem ? 'The saved request could not be read.' : 'There is no saved stock operation for this session.'}</p>
        ) : (
          <>
            <p className="rounded-xl bg-mf-accent-soft p-3 text-sm leading-6 text-mf-accent">{physical ? (type === 'Adjustment' ? 'Correct recorded physical stock. The original receipt, cost and availability restrictions stay in place.' : 'Disposal permanently reduces recorded physical stock and preserves the receipt history.') : receipt ?
              'Each receipt creates a separate internal batch, even when the manufacturer lot matches another receipt.' :
              'The server uses earliest expiry first for expiry-tracked stock and oldest receipts first for other stock. It excludes unavailable stock and fills the entire request using up to 25 batches.'}</p>
            <fieldset disabled={busy || locked} className="min-w-0 space-y-3">
              {!physical && <><RecordPicker resource="items" label="Item" selected={selection} onSelect={(row) => {
                setSelection(row);
                setErrors((previous) => ({ ...previous, item: undefined }));
              }} request={request} revision={revision} activeOnly required />
              <FieldError>{errors.item}</FieldError>
              {targetId && <ReadState result={detail} label="current item stock" onRetry={refreshAvailability}>
                {({ data }) => <p className="text-sm text-mf-muted [overflow-wrap:anywhere]">
                  {data.sku} · {data.category} · Stock unit {data.stockUnit} · {data.tracksExpiry ? 'Expiry required' : 'Expiry optional'}
                </p>}
              </ReadState>}</>}
              {field('quantity', 'Quantity', { required: true, maxLength: 16, inputMode: 'numeric' })}
              {physical ? <ReadState result={detail} label="current batch stock" onRetry={refreshAvailability}>
                {(value) => <PhysicalFields type={type} batch={value.data} form={form} errors={errors} onChange={change} />}
              </ReadState> : receipt ? <ReceiptFields item={item} supplier={supplier} onSupplier={(row) => {
                setSupplier(row);
                setErrors((previous) => ({ ...previous, supplier: undefined }));
              }} request={request} revision={revision} form={form} field={field} errors={errors} /> :
                <IssueFields item={item} request={request} revision={revision} form={form} errors={errors}
                  onChange={change} onRefresh={refreshAvailability} />}
              {field('reason', 'Reason', { required: true, multiline: true, maxLength: stockTextLimits.reason })}
              {field('referenceNumber', 'Reference number (optional)', { maxLength: stockTextLimits.referenceNumber })}
            </fieldset>
          </>
        )}
        <p className="text-xs leading-5 text-mf-muted">{persistenceNote}</p>
        <div className={modalActions}>
          <Button onClick={onClose} disabled={busy}>{pending ? 'Close and keep saved request' : 'Close'}</Button>
          {(!recovering || pending) && <Button type="submit" variant="primary" className={!recovering && type === 'Disposal' ? 'bg-mf-danger-action! hover:bg-mf-danger-action-hover! text-white!' : ''}
            disabled={busy || locked || (!pending && Boolean(targetId && (detail.loading || detail.error)))}>
            {busy ? 'Checking stock operation…' : recovering ? 'Retry saved operation' : physical ? type === 'Adjustment' ? 'Record adjustment' : 'Confirm disposal' : receipt ? 'Record receipt' : 'Record issue'}
          </Button>}
        </div>
      </form>
    </Modal>
  );
}
