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
import { Factory, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { adjustStock, toNumber, type ProductRecord } from './stockHelpers';

interface Line {
  key: number;
  productId: string;
  quantity: string;
  unitCost: string;
}

interface Batch {
  id: string | number;
  batch_number: string;
  finished_product_id: string | number;
  batch_date: string;
  status?: string;
  output_quantity: number | string;
  wastage_quantity: number | string;
  yield_percentage: number | string;
  total_input_cost: number | string;
  packaging_cost: number | string;
  unit_cost: number | string;
}

let lineKey = 0;
const newLine = (): Line => ({ key: ++lineKey, productId: '', quantity: '', unitCost: '' });

export default function Production() {
  const { db } = useDatabase();
  const { currentCompany } = useCurrentCompany();
  const companyId = Number(currentCompany?.id) || 1;

  const [finishedProducts, setFinishedProducts] = useState<ProductRecord[]>([]);
  const [rawMaterials, setRawMaterials] = useState<ProductRecord[]>([]);
  const [packaging, setPackaging] = useState<ProductRecord[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [finishedProductId, setFinishedProductId] = useState('');
  const [batchDate, setBatchDate] = useState(new Date().toISOString().slice(0, 10));
  const [plannedQty, setPlannedQty] = useState('');
  const [outputQty, setOutputQty] = useState('');
  const [wastageQty, setWastageQty] = useState('0');
  const [notes, setNotes] = useState('');
  const [inputs, setInputs] = useState<Line[]>([newLine()]);
  const [packagingLines, setPackagingLines] = useState<Line[]>([newLine()]);

  const load = useCallback(async () => {
    setLoading(true);
    const [productResult, batchResult] = await Promise.all([
      db.select<ProductRecord>('products'),
      db.select<Batch>('production_batches'),
    ]);
    for (const result of [productResult, batchResult]) {
      if (result.error) toast.error(`Load failed: ${result.error.message}`);
    }
    const allProducts = productResult.data || [];
    const finished = allProducts.filter((p) => p.item_class === 'finished_good');
    const raw = allProducts.filter((p) => p.item_class === 'raw_material');
    const pack = allProducts.filter((p) => p.item_class === 'packaging');
    setFinishedProducts(finished);
    setRawMaterials(raw);
    setPackaging(pack);
    setBatches(batchResult.data || []);
    if (!finishedProductId && finished.length) setFinishedProductId(String(finished[0].id));
    setInputs((prev) => prev.map((line) => ({ ...line, productId: line.productId || (raw[0] ? String(raw[0].id) : '') })));
    setPackagingLines((prev) => prev.map((line) => ({ ...line, productId: line.productId || (pack[0] ? String(pack[0].id) : '') })));
    setLoading(false);
  }, [db, companyId, finishedProductId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, companyId]);

  const updateLine = (setter: React.Dispatch<React.SetStateAction<Line[]>>, key: number, patch: Partial<Line>) => {
    setter((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const inputQty = inputs.reduce((sum, line) => sum + toNumber(line.quantity), 0);
  const inputCost = inputs.reduce((sum, line) => sum + toNumber(line.quantity) * toNumber(line.unitCost), 0);
  const packagingCost = packagingLines.reduce((sum, line) => sum + toNumber(line.quantity) * toNumber(line.unitCost), 0);
  const producedQty = toNumber(outputQty);
  const yieldPercentage = inputQty > 0 ? (producedQty / inputQty) * 100 : 0;
  const unitCost = producedQty > 0 ? (inputCost + packagingCost) / producedQty : 0;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const finished = finishedProducts.find((p) => String(p.id) === finishedProductId);
    if (!finished) return toast.error('Select a finished product');
    if (producedQty <= 0) return toast.error('Output quantity must be greater than zero');
    if (!inputs.some((line) => toNumber(line.quantity) > 0)) return toast.error('Add at least one raw material input');

    setSaving(true);
    try {
      const batchNumber = `PB-${Date.now()}`;
      const batchResult = await db.insert('production_batches', {
        company_id: companyId,
        batch_number: batchNumber,
        finished_product_id: Number(finished.id),
        batch_date: batchDate,
        status: 'completed',
        planned_quantity: toNumber(plannedQty),
        output_quantity: producedQty,
        wastage_quantity: toNumber(wastageQty),
        yield_percentage: yieldPercentage,
        total_input_cost: inputCost,
        packaging_cost: packagingCost,
        unit_cost: unitCost,
        notes: notes || null,
        completed_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      });
      if (batchResult.error) throw batchResult.error;
      const batchId = batchResult.id || batchNumber;

      for (const line of inputs) {
        const qty = toNumber(line.quantity);
        if (qty <= 0 || !line.productId) continue;
        const product = rawMaterials.find((p) => String(p.id) === line.productId);
        const cost = toNumber(line.unitCost);
        const lineResult = await db.insert('batch_inputs', {
          batch_id: Number(batchId),
          product_id: Number(line.productId),
          quantity: qty,
          unit_cost: cost,
          line_cost: qty * cost,
        });
        if (lineResult.error) throw lineResult.error;
        if (product) {
          await adjustStock(db, companyId, product, -qty, 'OUT', 'PRODUCTION_BATCH', batchId, 'raw_material', `Batch ${batchNumber} input`, cost);
        }
      }

      for (const line of packagingLines) {
        const qty = toNumber(line.quantity);
        if (qty <= 0 || !line.productId) continue;
        const product = packaging.find((p) => String(p.id) === line.productId);
        const cost = toNumber(line.unitCost);
        const lineResult = await db.insert('packaging_usage', {
          batch_id: Number(batchId),
          product_id: Number(line.productId),
          quantity: qty,
          unit_cost: cost,
          line_cost: qty * cost,
        });
        if (lineResult.error) throw lineResult.error;
        if (product) {
          await adjustStock(db, companyId, product, -qty, 'OUT', 'PRODUCTION_BATCH', batchId, 'packaging', `Batch ${batchNumber} packaging`, cost);
        }
      }

      const outputResult = await db.insert('batch_outputs', {
        batch_id: Number(batchId),
        product_id: Number(finished.id),
        quantity: producedQty,
        unit_cost: unitCost,
        line_cost: producedQty * unitCost,
      });
      if (outputResult.error) throw outputResult.error;

      await adjustStock(db, companyId, finished, producedQty, 'IN', 'PRODUCTION_BATCH', batchId, 'finished_good', `Batch ${batchNumber} output`, unitCost);
      if (unitCost > 0) {
        await db.update('products', String(finished.id), { cost_price: unitCost });
      }

      toast.success(`Batch ${batchNumber} completed — yield ${yieldPercentage.toFixed(1)}%`);
      setPlannedQty('');
      setOutputQty('');
      setWastageQty('0');
      setNotes('');
      setInputs([newLine()]);
      setPackagingLines([newLine()]);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to complete batch');
    } finally {
      setSaving(false);
    }
  };

  const renderLines = (
    lines: Line[],
    setter: React.Dispatch<React.SetStateAction<Line[]>>,
    options: ProductRecord[],
    label: string,
  ) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label>{label}</Label>
        <Button type="button" variant="ghost" size="sm" onClick={() => setter((prev) => [...prev, newLine()])}>
          <Plus className="mr-1 h-3 w-3" /> Add line
        </Button>
      </div>
      {lines.map((line) => (
        <div key={line.key} className="grid grid-cols-[1fr_80px_90px_32px] gap-2">
          <Select value={line.productId} onValueChange={(value) => updateLine(setter, line.key, { productId: value })}>
            <SelectTrigger><SelectValue placeholder="Item" /></SelectTrigger>
            <SelectContent>
              {options.map((p) => (
                <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input type="number" step="0.001" min="0" placeholder="Qty" value={line.quantity} onChange={(e) => updateLine(setter, line.key, { quantity: e.target.value })} />
          <Input type="number" step="0.01" min="0" placeholder="Cost" value={line.unitCost} onChange={(e) => updateLine(setter, line.key, { unitCost: e.target.value })} />
          <Button type="button" variant="ghost" size="icon" onClick={() => setter((prev) => prev.filter((item) => item.key !== line.key))}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Production</h1>
          <p className="text-sm text-muted-foreground">Convert raw tomatoes and honey into processed, packaged goods.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Factory className="h-5 w-5" /> New production batch</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-2 md:col-span-2">
                <Label>Finished product</Label>
                <Select value={finishedProductId} onValueChange={setFinishedProductId}>
                  <SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger>
                  <SelectContent>
                    {finishedProducts.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Batch date</Label>
                <Input type="date" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label>Planned quantity</Label>
                <Input type="number" step="0.001" min="0" value={plannedQty} onChange={(e) => setPlannedQty(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Output quantity</Label>
                <Input type="number" step="0.001" min="0" value={outputQty} onChange={(e) => setOutputQty(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label>Wastage</Label>
                <Input type="number" step="0.001" min="0" value={wastageQty} onChange={(e) => setWastageQty(e.target.value)} />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label>Notes</Label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional batch notes" />
              </div>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              {renderLines(inputs, setInputs, rawMaterials, 'Raw material inputs')}
              {renderLines(packagingLines, setPackagingLines, packaging, 'Packaging used')}
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted p-3 text-sm">
              <div><span className="text-muted-foreground">Input cost</span><p className="font-semibold">{inputCost.toFixed(2)}</p></div>
              <div><span className="text-muted-foreground">Packaging cost</span><p className="font-semibold">{packagingCost.toFixed(2)}</p></div>
              <div><span className="text-muted-foreground">Yield / unit cost</span><p className="font-semibold">{yieldPercentage.toFixed(1)}% / {unitCost.toFixed(2)}</p></div>
            </div>

            <Button type="submit" disabled={saving || !finishedProducts.length}>
              {saving ? 'Completing batch...' : 'Complete batch'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Batch history</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Batch</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Output</TableHead>
                <TableHead className="text-right">Yield</TableHead>
                <TableHead className="text-right">Wastage</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((batch) => {
                const product = finishedProducts.find((p) => String(p.id) === String(batch.finished_product_id));
                return (
                  <TableRow key={batch.id}>
                    <TableCell className="font-medium">{batch.batch_number}</TableCell>
                    <TableCell>{batch.batch_date}</TableCell>
                    <TableCell>{product?.name || `#${batch.finished_product_id}`}</TableCell>
                    <TableCell className="text-right">{toNumber(batch.output_quantity)}</TableCell>
                    <TableCell className="text-right">{toNumber(batch.yield_percentage).toFixed(1)}%</TableCell>
                    <TableCell className="text-right">{toNumber(batch.wastage_quantity)}</TableCell>
                    <TableCell className="text-right">{toNumber(batch.unit_cost).toFixed(2)}</TableCell>
                    <TableCell><Badge variant="secondary">{batch.status || 'completed'}</Badge></TableCell>
                  </TableRow>
                );
              })}
              {!batches.length && (
                <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No batches yet</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
