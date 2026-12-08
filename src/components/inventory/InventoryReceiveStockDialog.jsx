import { parsePaise, utcDay } from '../billing/billingApi.js';
import { DetailsGrid, FieldError } from './InventoryUi.jsx';
import RecordPicker from './InventoryRecordPicker.jsx';
import { exactStockValue, stockQuantity, stockTextLimits } from './inventoryStockForm.js';
import { quantity, valueLabel } from './inventoryFormat.js';

export default function ReceiptFields({ item, supplier, onSupplier, request, revision, form, errors, field }) {
  const amount = stockQuantity(form.quantity);
  const cost = parsePaise(form.cost);
  const physical = item?.stock.physicalOnHandQuantity;
  const after = Number.isSafeInteger(physical) && amount !== null ? physical + amount : null;
  const total = exactStockValue(amount, cost);
  const unit = item?.stockUnit;
  const today = utcDay();
  return (
    <>
      <div>
        <RecordPicker resource="suppliers" label="Supplier" selected={supplier} onSelect={onSupplier}
          request={request} revision={revision} activeOnly required />
        <FieldError>{errors.supplier}</FieldError>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('cost', 'Unit acquisition cost (INR)', { required: true, inputMode: 'decimal', maxLength: 20, placeholder: '0.00' })}
        {field('manufacturerLotNumber', 'Manufacturer lot (optional)', { maxLength: stockTextLimits.manufacturerLotNumber })}
        {field('manufacturedOn', 'Manufactured (UTC, optional)', { type: 'date', max: today })}
        {field('expiresOn', 'Expiry (UTC' + (item?.tracksExpiry ? ')' : ', optional)'),
          { type: 'date', min: today, required: item?.tracksExpiry === true })}
      </div>
      <section aria-label="Receipt estimate" className="space-y-2">
        <h3 className="font-semibold">Receipt estimate</h3>
        <DetailsGrid fields={[
          ['Item', item?.name ?? 'Choose an item'], ['Supplier', supplier?.name ?? 'Choose a supplier'],
          ['Received quantity', quantity(amount, unit)], ['Unit acquisition cost', valueLabel(cost)],
          ['Total acquisition value', valueLabel(total)], ['Current physical stock', quantity(physical, unit)],
          ['Estimated physical stock after receipt', quantity(after, unit)],
        ]} />
      </section>
    </>
  );
}
