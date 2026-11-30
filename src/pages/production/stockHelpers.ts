import type { IDatabase } from '@/integrations/database/types';

export interface ProductRecord {
  id: string | number;
  name: string;
  stock_quantity?: number | string | null;
  cost_price?: number | string | null;
  unit_price?: number | string | null;
  item_class?: string | null;
  unit_of_measure?: string | null;
  batch_tracked?: number | string | null;
}

export const toNumber = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Adjust a product's stock level and write a matching stock movement.
 * Quantity is signed: positive = stock in, negative = stock out.
 */
export async function adjustStock(
  db: IDatabase,
  companyId: number,
  product: ProductRecord,
  quantity: number,
  movementType: 'IN' | 'OUT',
  referenceType: string,
  referenceId: string | number | null,
  inventoryClass: 'raw_material' | 'packaging' | 'finished_good',
  notes: string,
  costPerUnit: number,
): Promise<void> {
  const currentStock = toNumber(product.stock_quantity);
  const newStock = currentStock + quantity;

  const updateResult = await db.update('products', String(product.id), {
    stock_quantity: newStock,
  });
  if (updateResult.error) throw updateResult.error;

  const movementResult = await db.insert('stock_movements', {
    company_id: companyId,
    product_id: Number(product.id),
    movement_type: movementType,
    reference_type: referenceType,
    reference_id: referenceId,
    quantity: Math.abs(quantity),
    cost_per_unit: costPerUnit,
    notes,
    movement_date: new Date().toISOString().slice(0, 10),
    inventory_class: inventoryClass,
    batch_id: referenceType === 'PRODUCTION_BATCH' ? Number(referenceId) : null,
  });
  if (movementResult.error) throw movementResult.error;
}
