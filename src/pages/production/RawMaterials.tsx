import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useDatabase } from '@/hooks/useDatabase';
import { useCurrentCompany } from '@/contexts/CompanyContext';
import { toast } from 'sonner';
import { PackagePlus, RefreshCw } from 'lucide-react';
import { adjustStock, toNumber, type ProductRecord } from './stockHelpers';

interface Purchase {
  id: string | number;
  product_id: string | number;
  purchase_number: string;
  purchase_date: string;
  quantity: number | string;
  unit_cost: number | string;
  total_cost: number | string;
  invoice_reference?: string | null;
  status?: string;
}

export default function RawMaterials() {
  const { db } = useDatabase();
  const { currentCompany } = useCurrentCompany();
  const companyId = Number(currentCompany?.id) || 1;

  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string | number; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: string | number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);

  const [newMaterialOpen, setNewMaterialOpen] = useState(false);
  const [newMaterialName, setNewMaterialName] = useState('');
  const [newMaterialUnit, setNewMaterialUnit] = useState('kg');
  const [newMaterialCost, setNewMaterialCost] = useState('');
  const [newSupplierOpen, setNewSupplierOpen] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierContact, setNewSupplierContact] = useState('');
  const [newSupplierPhone, setNewSupplierPhone] = useState('');
  const [newSupplierEmail, setNewSupplierEmail] = useState('');

  const [productId, setProductId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [invoiceReference, setInvoiceReference] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [productResult, purchaseResult, supplierResult, categoryResult] = await Promise.all([
      db.select<ProductRecord>('products'),
      db.select<Purchase>('raw_material_purchases'),
      db.select<{ id: string | number; name: string }>('suppliers'),
      db.select<{ id: string | number; name: string }>('product_categories'),
    ]);
    if (productResult.error) toast.error(`Failed to load raw materials: ${productResult.error.message}`);
    if (purchaseResult.error) toast.error(`Failed to load purchases: ${purchaseResult.error.message}`);
    const rawProducts = (productResult.data || []).filter((p) => p.item_class === 'raw_material');
    setProducts(rawProducts);
    setPurchases(purchaseResult.data || []);
    setSuppliers(supplierResult.data || []);
    setCategories(categoryResult.data || []);
    setLoading(false);
  }, [db, companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!productId && products.length) setProductId(String(products[0].id));
  }, [products, productId]);

  const handleCreateMaterial = async () => {
    if (!newMaterialName.trim()) return toast.error('Enter a name for the raw material');
    setCreating(true);
    try {
      const categoryId = categories.find((c) => c.name === 'Raw Materials')?.id
        || categories[0]?.id
        || null;
      const result = await db.insert('products', {
        company_id: companyId,
        category_id: categoryId ? Number(categoryId) : null,
        name: newMaterialName.trim(),
        sku: `RAW-${Date.now()}`,
        unit_of_measure: newMaterialUnit.trim() || 'kg',
        unit_price: 0,
        cost_price: toNumber(newMaterialCost),
        stock_quantity: 0,
        item_class: 'raw_material',
        batch_tracked: 1,
        status: 'active',
      });
      if (result.error) throw result.error;
      toast.success(`${newMaterialName.trim()} added to raw materials`);
      setNewMaterialName('');
      setNewMaterialCost('');
      setNewMaterialOpen(false);
      await load();
      setProductId(String(result.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add raw material');
    } finally {
      setCreating(false);
    }
  };

  const handleCreateSupplier = async () => {
    if (!newSupplierName.trim()) return toast.error('Enter a supplier name');
    setCreating(true);
    try {
      const result = await db.insert('suppliers', {
        company_id: companyId,
        name: newSupplierName.trim(),
        contact_person: newSupplierContact.trim() || null,
        phone: newSupplierPhone.trim() || null,
        email: newSupplierEmail.trim() || null,
        status: 'active',
      });
      if (result.error) throw result.error;
      toast.success(`${newSupplierName.trim()} added to suppliers`);
      setNewSupplierName('');
      setNewSupplierContact('');
      setNewSupplierPhone('');
      setNewSupplierEmail('');
      setNewSupplierOpen(false);
      await load();
      setSupplierId(String(result.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add supplier');
    } finally {
      setCreating(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const product = products.find((p) => String(p.id) === productId);
    const qty = toNumber(quantity);
    const cost = toNumber(unitCost);
    if (!product) return toast.error('Select a raw material');
    if (qty <= 0) return toast.error('Quantity must be greater than zero');

    setSaving(true);
    try {
      const purchaseNumber = `RP-${Date.now()}`;
      const total = qty * cost;
      const result = await db.insert('raw_material_purchases', {
        company_id: companyId,
        supplier_id: supplierId ? Number(supplierId) : null,
        product_id: Number(product.id),
        purchase_number: purchaseNumber,
        purchase_date: purchaseDate,
        quantity: qty,
        unit_cost: cost,
        total_cost: total,
        invoice_reference: invoiceReference || null,
        notes: notes || null,
        status: 'received',
      });
      if (result.error) throw result.error;

      await adjustStock(
        db,
        companyId,
        product,
        qty,
        'IN',
        'RAW_PURCHASE',
        result.id || purchaseNumber,
        'raw_material',
        `Purchase ${purchaseNumber}${invoiceReference ? ` - ${invoiceReference}` : ''}`,
        cost,
      );

      if (cost > 0) {
        await db.update('products', String(product.id), { cost_price: cost });
      }

      toast.success(`Recorded ${qty} ${product.unit_of_measure || 'kg'} of ${product.name}`);
      setQuantity('');
      setInvoiceReference('');
      setNotes('');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to record purchase');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Raw Materials</h1>
          <p className="text-sm text-muted-foreground">
            Record purchases of unprocessed tomatoes, honey and other inputs.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PackagePlus className="h-5 w-5" /> Record purchase
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label>Raw material</Label>
                <Select
                  value={productId}
                  onValueChange={(value) => {
                    if (value === '__new_material__') {
                      setNewMaterialOpen(true);
                      return;
                    }
                    setProductId(value);
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Select material" /></SelectTrigger>
                  <SelectContent>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                    ))}
                    <SelectItem value="__new_material__" className="font-medium text-primary">+ New raw material</SelectItem>
                  </SelectContent>
                </Select>
                {newMaterialOpen && (
                  <div className="space-y-2 rounded-md border border-primary/20 bg-primary-light/40 p-3">
                    <p className="text-xs font-semibold">Add a new raw material</p>
                    <Input placeholder="Name (e.g. Fresh Tomatoes)" value={newMaterialName} onChange={(e) => setNewMaterialName(e.target.value)} />
                    <div className="grid grid-cols-2 gap-2">
                      <Input placeholder="Unit (kg, litres...)" value={newMaterialUnit} onChange={(e) => setNewMaterialUnit(e.target.value)} />
                      <Input type="number" step="0.01" min="0" placeholder="Unit cost" value={newMaterialCost} onChange={(e) => setNewMaterialCost(e.target.value)} />
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" onClick={() => void handleCreateMaterial()} disabled={creating}>
                        {creating ? 'Saving...' : 'Add material'}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setNewMaterialOpen(false)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label>Supplier</Label>
                <Select
                  value={supplierId}
                  onValueChange={(value) => {
                    if (value === '__new_supplier__') {
                      setNewSupplierOpen(true);
                      return;
                    }
                    setSupplierId(value);
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Optional supplier" /></SelectTrigger>
                  <SelectContent>
                    {suppliers.map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                    ))}
                    <SelectItem value="__new_supplier__" className="font-medium text-primary">+ New supplier</SelectItem>
                  </SelectContent>
                </Select>
                {newSupplierOpen && (
                  <div className="space-y-2 rounded-md border border-primary/20 bg-primary-light/40 p-3">
                    <p className="text-xs font-semibold">Add a new supplier</p>
                    <Input placeholder="Supplier name" value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} />
                    <Input placeholder="Contact person" value={newSupplierContact} onChange={(e) => setNewSupplierContact(e.target.value)} />
                    <div className="grid grid-cols-2 gap-2">
                      <Input placeholder="Phone" value={newSupplierPhone} onChange={(e) => setNewSupplierPhone(e.target.value)} />
                      <Input type="email" placeholder="Email" value={newSupplierEmail} onChange={(e) => setNewSupplierEmail(e.target.value)} />
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" onClick={() => void handleCreateSupplier()} disabled={creating}>
                        {creating ? 'Saving...' : 'Add supplier'}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setNewSupplierOpen(false)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Quantity</Label>
                  <Input type="number" step="0.001" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
                </div>
                <div className="space-y-2">
                  <Label>Unit cost (KES)</Label>
                  <Input type="number" step="0.01" min="0" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Purchase date</Label>
                <Input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label>Invoice / reference</Label>
                <Input value={invoiceReference} onChange={(e) => setInvoiceReference(e.target.value)} placeholder="Optional" />
              </div>
              <div className="space-y-2">
                <Label>Notes</Label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
              </div>
              <Button type="submit" className="w-full" disabled={saving || !products.length}>
                {saving ? 'Saving...' : 'Record purchase'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Current stock</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Material</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">In stock</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.name}</TableCell>
                    <TableCell>{p.unit_of_measure || '-'}</TableCell>
                    <TableCell className="text-right">{toNumber(p.stock_quantity)}</TableCell>
                    <TableCell className="text-right">{toNumber(p.cost_price).toFixed(2)}</TableCell>
                  </TableRow>
                ))}
                {!products.length && (
                  <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No raw materials yet</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Purchase history</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Material</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {purchases.map((p) => {
                const product = products.find((item) => String(item.id) === String(p.product_id));
                return (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.purchase_number}</TableCell>
                    <TableCell>{p.purchase_date}</TableCell>
                    <TableCell>{product?.name || `#${p.product_id}`}</TableCell>
                    <TableCell className="text-right">{toNumber(p.quantity)}</TableCell>
                    <TableCell className="text-right">{toNumber(p.unit_cost).toFixed(2)}</TableCell>
                    <TableCell className="text-right">{toNumber(p.total_cost).toFixed(2)}</TableCell>
                    <TableCell>{p.invoice_reference || '-'}</TableCell>
                    <TableCell><Badge variant="secondary">{p.status || 'received'}</Badge></TableCell>
                  </TableRow>
                );
              })}
              {!purchases.length && (
                <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No purchases recorded yet</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
