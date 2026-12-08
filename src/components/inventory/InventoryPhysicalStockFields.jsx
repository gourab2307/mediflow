import { Field } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { DetailsGrid, FieldError } from './InventoryUi.jsx';
import { quantity, valueLabel } from './inventoryFormat.js';
import { preparePhysicalStock } from './inventoryStockForm.js';

export default function InventoryPhysicalStockFields({ type, batch, form, onChange, errors }) {
  if (!batch) return null;
  const { after, value } = preparePhysicalStock(type, form, batch);
  const unit = batch.item?.stockUnit;
  return <div className="space-y-3">
    <DetailsGrid fields={[
      ['Item', batch.item?.name ?? 'Unavailable'], ['SKU', batch.item?.sku ?? 'Unavailable'],
      ['Batch', batch.batchNumber], ['Manufacturer lot', batch.manufacturerLotNumber || 'Not recorded'],
      ['Supplier', batch.supplier?.name ?? 'Unavailable'], ['Expiry / availability', batch.expiryStatus + ' · ' + batch.availability],
      ['Physical', quantity(batch.onHandQuantity, unit)], ['Usable', quantity(batch.usableQuantity, unit)],
      ['Historical unit cost', valueLabel(batch.currency === 'INR' ? batch.unitCostPaise : null)],
    ]} />
    {type === 'Adjustment' && <Field label="Adjustment direction">
      <select className={inputClass} value={form.direction} onChange={(event) => onChange('direction', event.target.value)}>
        <option value="">Choose direction</option><option>Increase</option><option>Decrease</option>
      </select>
      <FieldError>{errors.direction}</FieldError>
    </Field>}
    <DetailsGrid fields={[
      ['Estimated physical stock after change', quantity(after, unit)],
      [type === 'Disposal' ? 'Estimated disposal acquisition value' : 'Estimated acquisition-value change',
        value === null || batch.currency !== 'INR' ? 'Unavailable' : (type === 'Adjustment' && form.direction === 'Increase' ? '+' : '−') + valueLabel(value)],
    ]} />
    <FieldError>{errors.batch}</FieldError>
  </div>;
}
