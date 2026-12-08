import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Boxes, ChartNoAxesCombined, CircleCheck, Layers, ListOrdered, PackageMinus, PackagePlus, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, InlineError } from './billing/BillingUi.jsx';
import { inventoryRequest } from './inventory/inventoryApi.js';
import InventoryOverview from './inventory/InventoryOverview.jsx';
import InventoryItems from './inventory/InventoryItems.jsx';
import InventoryItemDialog from './inventory/InventoryItemDialogs.jsx';
import InventorySuppliers from './inventory/InventorySuppliers.jsx';
import InventorySupplierDialog from './inventory/InventorySupplierDialogs.jsx';
import InventoryMovements from './inventory/InventoryMovements.jsx';
import InventoryMovementDialog, { InventoryHistoricalOperation } from './inventory/InventoryMovementDialogs.jsx';
import InventoryBatches from './inventory/InventoryBatches.jsx';
import InventoryBatchDialog from './inventory/InventoryBatchDialogs.jsx';
import { defaultExpiryWindow } from './inventory/inventoryBatch.js';
import InventoryStockDialog from './inventory/InventoryStockDialogs.jsx';
import InventoryOperationResult from './inventory/InventoryOperationResult.jsx';
import { loadStockRecovery, recoveryKey, stockAdminId } from './inventory/inventoryStockRecovery.js';

const sections = [
  { name: 'Overview', icon: ChartNoAxesCombined },
  { name: 'Items', icon: Boxes },
  { name: 'Batches', icon: Layers },
  { name: 'Suppliers', icon: Truck },
  { name: 'Stock Movements', icon: ListOrdered },
];

function InventoryWorkspace({ token, logout, adminId }) {
  const [section, setSection] = useState(sections[0]);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [ledger, setLedger] = useState(null);
  const [days, setDays] = useState(defaultExpiryWindow);
  const [lookup, setLookup] = useState({ version: 0, search: '' });
  const heading = useId();
  const workspaceHeading = useRef(null);
  const directoryHeading = useRef(null);
  const opener = useRef(null);
  const [recovery, setRecovery] = useState(() => loadStockRecovery(adminId));
  const refreshRecovery = useCallback(() => setRecovery(loadStockRecovery(adminId)), [adminId]);
  const canCoordinate = typeof navigator.locks?.request === 'function' && typeof globalThis.crypto?.randomUUID === 'function';
  useEffect(() => {
    if (!adminId) return;
    const key = recoveryKey(adminId);
    function update(event) {
      if (event.key !== key && event.key !== null) return;
      refreshRecovery();
      if (event.key === key && event.newValue) {
        setDialog((current) => current?.stock ? { action: 'recovery', stock: true } : current);
      }
    }
    window.addEventListener('storage', update);
    window.addEventListener('focus', refreshRecovery);
    return () => {
      window.removeEventListener('storage', update);
      window.removeEventListener('focus', refreshRecovery);
    };
  }, [adminId, refreshRecovery]);
  const request = useCallback(async (resource, options) => {
    try {
      return await inventoryRequest(token, resource, options);
    } catch (error) {
      if (error.status === 401 && !options?.signal?.aborted) logout();
      throw error;
    }
  }, [logout, token]);
  const itemsSelected = section.name === 'Items';
  const suppliersSelected = section.name === 'Suppliers';
  const batchesSelected = section.name === 'Batches';
  const movementsSelected = section.name === 'Stock Movements';
  const fallback = itemsSelected || suppliersSelected || batchesSelected || movementsSelected ? directoryHeading : workspaceHeading;
  function open(record) {
    if (!dialog) opener.current = document.activeElement;
    setNotice('');
    setDialog(record);
  }
  const openItem = (action, itemId) => open({ action, itemId });
  const openSupplier = (action, supplierId) => open({ action, supplierId, supplier: true });
  const openBatch = (action, batchId) => open({ action, batchId });
  function openStock(action, preselected) {
    const saved = loadStockRecovery(adminId);
    setRecovery(saved);
    open({ action: saved.pending ? 'recovery' : action, stock: true, preselected });
  }
  function closeDialog() {
    const target = opener.current;
    setDialog(null);
    opener.current = null;
    requestAnimationFrame(() => {
      if (target && target !== document.body && target.isConnected && target.getClientRects().length && !target.disabled) target.focus({ preventScroll: true });
      else {
        const heading = fallback.current;
        heading?.classList.add('inventory-focus-heading');
        heading?.focus({ preventScroll: true });
      }
    });
  }
  function navigateLedger(filters) {
    setLedger(filters);
    setSection(sections.find((entry) => entry.name === 'Stock Movements'));
    setDialog(null);
    opener.current = null;
  }
  const invalidate = () => setRevision((value) => value + 1);
  function complete(message) {
    setNotice(message);
    invalidate();
    closeDialog();
  }
  function verifyCode(search) {
    setLookup(({ version }) => ({ search, version: version + 1 }));
    setDialog(null);
  }
  function confirmStock(confirmation) {
    invalidate();
    setDialog({ action: 'stockResult', confirmation });
  }
  const dialogKey = dialog && (dialog.action + (dialog.movementId ?? dialog.operationId ?? dialog.batchId ?? dialog.supplierId ?? dialog.itemId ?? ''));

  return (
    <section aria-labelledby={heading} className="inventory-workspace @container min-w-0 space-y-5 @xl:space-y-6">
      <header>
        <h2 id={heading} ref={workspaceHeading} tabIndex={-1} className="inventory-focus-heading text-2xl font-semibold tracking-tight @lg:text-3xl">Inventory</h2>
        <p className="mt-1.5 text-sm leading-6 text-mf-muted">Monitor available stock, expiry risks and acquisition costs across MediFlow.</p>
      </header>
      <nav aria-label="Inventory sections" className="flex flex-wrap gap-1.5 rounded-2xl border border-mf-border bg-mf-surface p-1.5 shadow-sm">
        {sections.map(({ name, icon: Icon }, index) => (
          <button type="button" key={name} aria-current={name === section.name ? 'page' : undefined}
            onClick={() => {
              setNotice('');
              setLookup({ version: 0, search: '' });
              setSection(sections[index]);
            }}
            className={'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold motion-safe:transition-colors ' +
              (name === section.name ? 'bg-mf-accent-soft text-mf-accent' : 'text-mf-muted hover:bg-mf-soft hover:text-mf-text')}>
            <Icon size={16} aria-hidden="true" />{name}
          </button>
        ))}
      </nav>
      {notice && <p role="status" className="flex items-center gap-2 rounded-xl bg-mf-success-soft p-3 text-sm font-medium text-mf-success">
        <CircleCheck size={17} aria-hidden="true" />{notice}
      </p>}
      {recovery.pending && (
        <aside className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-mf-border bg-mf-warn-soft p-3 text-sm text-mf-warn">
          <p role="status">A {recovery.pending.type.toLowerCase()} is awaiting confirmation in this browser.</p>
          <Button onClick={() => openStock('recovery')}>Verify saved operation</Button>
        </aside>
      )}
      {recovery.storageError && <InlineError onRetry={refreshRecovery}>{recovery.storageError}</InlineError>}
      {section.name === 'Overview' ? <InventoryOverview onViewMovements={() => navigateLedger({})} request={request} externalRevision={revision}
        onMovement={(movementId) => open({ action: 'movement', movementId })} onInspectItem={(id) => openItem('details', id)} onInspectBatch={(id) => openBatch('details', id)}
        stockActions={<>
          <Button variant="primary" onClick={() => openStock('receive')}><PackagePlus size={16} aria-hidden="true" />Receive stock</Button>
          <Button onClick={() => openStock('issue')}><PackageMinus size={16} aria-hidden="true" />Issue stock</Button>
        </>} />
        : itemsSelected ? <InventoryItems key={lookup.version} request={request} revision={revision} initialSearch={lookup.search}
          onOpen={openItem} onStock={openStock} headingRef={directoryHeading} />
          : suppliersSelected ? <InventorySuppliers key={lookup.version} request={request} revision={revision} initialSearch={lookup.search}
            onOpen={openSupplier} headingRef={directoryHeading} />
            : batchesSelected ? <InventoryBatches request={request} revision={revision} onOpen={openBatch}
              headingRef={directoryHeading} days={days} setDays={setDays} onStock={openStock} />
              : movementsSelected ? <InventoryMovements key={JSON.stringify(ledger)} initial={ledger} request={request} revision={revision} headingRef={directoryHeading}
                onView={(movementId) => open({ action: 'movement', movementId })} /> : (
        <section className="rounded-2xl border border-dashed border-mf-border bg-mf-surface px-5 py-12 text-center">
          <h3 className="text-lg font-semibold">{section.name}</h3>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-mf-muted">{section.description}</p>
        </section>
      )}
      {dialog && (dialog.movementId
        ? <InventoryMovementDialog key={dialogKey} {...dialog} request={request} fallback={fallback} onClose={closeDialog}
          onRecord={(kind, id) => (kind === 'item' ? openItem : openBatch)('details', id)}
          onOperation={(operationId, item, movement) => open({ action: 'operation', operationId, item, movement })} />
        : dialog.operationId
          ? <InventoryHistoricalOperation key={dialogKey} {...dialog} request={request} fallback={fallback} onClose={closeDialog} />
        : dialog.confirmation
        ? <InventoryOperationResult key={dialogKey} confirmation={dialog.confirmation} request={request} onClose={closeDialog} fallback={fallback} />
        : dialog.stock
          ? <InventoryStockDialog key={dialogKey} {...dialog} request={request} adminId={adminId} recovery={recovery}
            refreshRecovery={refreshRecovery} onClose={closeDialog} onConfirmed={confirmStock} onRecheck={invalidate}
            fallback={fallback} canCoordinate={canCoordinate} />
          : dialog.batchId
        ? <InventoryBatchDialog key={dialogKey} {...dialog} request={request} days={batchesSelected ? days : defaultExpiryWindow}
          onClose={closeDialog} onComplete={complete} onRecheck={invalidate} fallback={fallback}
          onStock={openStock} onLedger={navigateLedger} onAction={(action) => openBatch(action, dialog.batchId)}
          onOpenRecord={(kind, id) => (kind === 'item' ? openItem : openSupplier)('details', id)} />
        : dialog.supplier
          ? <InventorySupplierDialog key={dialogKey} {...dialog} request={request} onClose={closeDialog} onComplete={complete}
            onRecheck={invalidate} onCheckCode={verifyCode} fallback={fallback} onInspectBatch={(id) => openBatch('details', id)} />
          : <InventoryItemDialog key={dialogKey} {...dialog} request={request} onClose={closeDialog} onComplete={complete}
            onCheckSku={verifyCode} onLedger={navigateLedger} fallback={fallback} onInspectBatch={(id) => openBatch('details', id)} />
      )}
    </section>
  );
}

export default function InventoryManagement() {
  const { token, user, logout } = useAuth();
  const adminId = stockAdminId(user, token);
  return <InventoryWorkspace key={token + ':' + adminId} token={token} logout={logout} adminId={adminId} />;
}
