import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useDatabase } from '@/hooks/useDatabase';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toNumber, type ProductRecord } from './stockHelpers';

export default function FinishedGoods() {
  const { db } = useDatabase();
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await db.select<ProductRecord>('products');
    if (result.error) toast.error(`Failed to load finished goods: ${result.error.message}`);
    setProducts((result.data || []).filter((p) => p.item_class === 'finished_good'));
    setLoading(false);
  }, [db]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalStock = products.reduce((sum, p) => sum + toNumber(p.stock_quantity), 0);
  const totalValue = products.reduce((sum, p) => sum + toNumber(p.stock_quantity) * toNumber(p.cost_price), 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Finished Goods</h1>
          <p className="text-sm text-muted-foreground">Processed and packaged products ready for sale.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Products</p><p className="text-2xl font-bold">{products.length}</p></CardContent></Card>
        <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Units in stock</p><p className="text-2xl font-bold">{totalStock}</p></CardContent></Card>
        <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Stock value (KES)</p><p className="text-2xl font-bold">{totalValue.toFixed(2)}</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Processed inventory</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead className="text-right">In stock</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead className="text-right">Selling price</TableHead>
                <TableHead>Batch tracked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell>{p.unit_of_measure || '-'}</TableCell>
                  <TableCell className="text-right">{toNumber(p.stock_quantity)}</TableCell>
                  <TableCell className="text-right">{toNumber(p.cost_price).toFixed(2)}</TableCell>
                  <TableCell className="text-right">{toNumber(p.unit_price).toFixed(2)}</TableCell>
                  <TableCell>
                    <Badge variant={toNumber(p.batch_tracked) ? 'default' : 'secondary'}>
                      {toNumber(p.batch_tracked) ? 'Yes' : 'No'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {!products.length && (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No finished goods yet — run the migration to seed the product range</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
