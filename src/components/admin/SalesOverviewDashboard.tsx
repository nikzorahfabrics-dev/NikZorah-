import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import type { CategoryDoc, OrderDoc, ProductDoc } from '../../types/nikzorah';

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as any).toMillis === 'function') {
    return (ts as any).toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    return Number((ts as any).seconds) * 1000;
  }
  return 0;
}

const CATEGORY_COLORS = ['#6366F1', '#F06A28', '#10B981', '#0EA5E9', '#8B5CF6', '#EC4899'];

export const SalesOverviewDashboard: React.FC<{
  orders: OrderDoc[];
  products: ProductDoc[];
  categories: CategoryDoc[];
  onViewFinance?: () => void;
}> = ({ orders, products, categories, onViewFinance }) => {
  const { language } = useApp();
  const isUr = language === 'ur';
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(14);

  const dailyData = useMemo(() => {
    const now = new Date();
    const buckets: Array<{
      dateKey: string;
      label: string;
      orders: number;
      revenue: number;
    }> = [];

    for (let i = rangeDays - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const start = d.getTime();
      const end = start + 24 * 60 * 60 * 1000;

      let orderCount = 0;
      let revenue = 0;
      for (const o of orders) {
        if (o.orderStatus === 'Cancelled' || o.orderStatus === 'Returned') continue;
        const ms = toMillis(o.createdAt);
        if (ms >= start && ms < end) {
          orderCount += 1;
          revenue += Number(o.total || 0);
        }
      }

      buckets.push({
        dateKey: d.toISOString().slice(0, 10),
        label: d.toLocaleDateString('en-PK', { month: 'short', day: 'numeric' }),
        orders: orderCount,
        revenue,
      });
    }

    return buckets;
  }, [orders, rangeDays]);

  const topCategoriesData = useMemo(() => {
    const prodById = new Map<string, ProductDoc>();
    const prodByCode = new Map<string, ProductDoc>();
    products.forEach((p) => {
      prodById.set(p.id, p);
      if (p.code) prodByCode.set(p.code.toLowerCase(), p);
    });

    const catNameBySlug = new Map<string, string>();
    categories.forEach((c) => {
      catNameBySlug.set(c.slug.toLowerCase(), c.nameEn);
    });

    const agg = new Map<
      string,
      { categorySlug: string; name: string; units: number; revenue: number; orderCount: number }
    >();

    for (const o of orders) {
      if (o.orderStatus === 'Cancelled' || o.orderStatus === 'Returned') continue;
      const seenInOrder = new Set<string>();

      for (const item of o.items || []) {
        const matchedProd =
          prodById.get(item.productId) ||
          (item.code ? prodByCode.get(item.code.toLowerCase()) : undefined);
        const slug = (matchedProd?.categorySlug || 'general').toLowerCase();
        const label =
          catNameBySlug.get(slug) ||
          slug
            .split('-')
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(' ');

        const cur = agg.get(slug) || {
          categorySlug: slug,
          name: label,
          units: 0,
          revenue: 0,
          orderCount: 0,
        };
        const qty = Number(item.quantity || 1);
        const lineRev = Number(item.unitPrice || 0) * qty;
        cur.units += qty;
        cur.revenue += lineRev;
        if (!seenInOrder.has(slug)) {
          cur.orderCount += 1;
          seenInOrder.add(slug);
        }
        agg.set(slug, cur);
      }
    }

    // Fallback to product salesCount if order line items are empty
    if (agg.size === 0) {
      products.forEach((p) => {
        const count = Number(p.salesCount || 0);
        if (count <= 0) return;
        const slug = (p.categorySlug || 'general').toLowerCase();
        const label =
          catNameBySlug.get(slug) ||
          slug
            .split('-')
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(' ');
        const cur = agg.get(slug) || {
          categorySlug: slug,
          name: label,
          units: 0,
          revenue: 0,
          orderCount: 0,
        };
        cur.units += count;
        cur.revenue += count * Number(p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice || 0);
        agg.set(slug, cur);
      });
    }

    return Array.from(agg.values())
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
      .slice(0, 6);
  }, [orders, products, categories]);

  const summary = useMemo(() => {
    const totalOrders = dailyData.reduce((s, d) => s + d.orders, 0);
    const totalRevenue = dailyData.reduce((s, d) => s + d.revenue, 0);
    const avgOrder = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;
    return { totalOrders, totalRevenue, avgOrder };
  }, [dailyData]);

  return (
    <section
      aria-label="Sales Overview"
      className="rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 sm:p-6 space-y-6"
    >
      {/* Header & Range Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#6366F1]" />
            <span>{isUr ? 'فروخت کا جائزہ' : 'Sales Overview'}</span>
          </h2>
          <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
            {isUr
              ? 'لائیو فائر اسٹور آرڈرز سے یومیہ آرڈرز اور سرفہرست کیٹیگریز'
              : 'Daily order volume & top-selling product categories from live Firestore orders'}
          </p>
        </div>

        <div className="flex items-center gap-2" dir="ltr">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] dark:border-white/10 p-0.5 bg-[#F8F9FB] dark:bg-[#0D1117]">
            {([7, 14, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  rangeDays === days
                    ? 'bg-[#6366F1] text-white'
                    : 'text-[#64748B] dark:text-[#9CA3AF] hover:text-[#1E242B] dark:hover:text-white'
                }`}
              >
                {days}D
              </button>
            ))}
          </div>
          {onViewFinance && (
            <button
              type="button"
              onClick={onViewFinance}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/10 hover:border-[#6366F1] text-[#1E242B] dark:text-white whitespace-nowrap"
            >
              {isUr ? 'مالیات' : 'Finances'}
            </button>
          )}
        </div>
      </div>

      {/* Period Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
          <p className="text-[11px] text-[#64748B]">
            {isUr ? `آرڈرز (${rangeDays} دن)` : `Orders (${rangeDays} Days)`}
          </p>
          <p className="font-mono-tabular text-lg font-bold text-[#1E242B] dark:text-white mt-0.5">
            {summary.totalOrders.toLocaleString()}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
          <p className="text-[11px] text-[#64748B]">
            {isUr ? `آرڈر آمدنی (${rangeDays} دن)` : `Order Revenue (${rangeDays} Days)`}
          </p>
          <p className="font-mono-tabular text-lg font-bold text-[#1E242B] dark:text-white mt-0.5">
            PKR {summary.totalRevenue.toLocaleString()}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10">
          <p className="text-[11px] text-[#64748B]">
            {isUr ? 'اوسط آرڈر مالیت' : 'Avg. Order Value'}
          </p>
          <p className="font-mono-tabular text-lg font-bold text-[#1E242B] dark:text-white mt-0.5">
            PKR {summary.avgOrder.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Two Recharts Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Daily Order Volume & Revenue Trend */}
        <div className="lg:col-span-7 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'یومیہ آرڈرز کی تعداد' : 'Daily Order Volume'}
            </span>
            <span className="text-[11px] text-[#64748B]">
              {isUr ? 'بارز: آرڈرز · لائن: آمدنی (PKR)' : 'Bars: Orders · Line: Revenue (PKR)'}
            </span>
          </div>
          <div className="h-[250px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailyData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" opacity={0.45} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="orders"
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="revenue"
                  orientation="right"
                  hide
                />
                <Tooltip
                  content={({ active, payload, label }: any) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = payload[0]?.payload;
                    return (
                      <div className="rounded-lg bg-white dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/15 px-3 py-2 shadow-md text-xs space-y-0.5">
                        <p className="font-semibold text-[#1E242B] dark:text-white">{label}</p>
                        <p className="font-mono-tabular text-[#6366F1]">
                          Orders: {row?.orders ?? 0}
                        </p>
                        <p className="font-mono-tabular text-[#F06A28]">
                          Revenue: PKR {Number(row?.revenue || 0).toLocaleString()}
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar
                  yAxisId="orders"
                  dataKey="orders"
                  name="Orders"
                  fill="#6366F1"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={24}
                />
                <Line
                  yAxisId="revenue"
                  type="monotone"
                  dataKey="revenue"
                  name="Revenue"
                  stroke="#F06A28"
                  strokeWidth={2}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top-Selling Product Categories */}
        <div className="lg:col-span-5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-[#F06A28]" />
              <span>{isUr ? 'زیادہ فروخت ہونے والی کیٹیگریز' : 'Top-Selling Product Categories'}</span>
            </span>
            <span className="text-[11px] text-[#64748B]">{isUr ? 'آمدنی کے لحاظ سے (PKR)' : 'By Revenue (PKR)'}</span>
          </div>

          {topCategoriesData.length === 0 ? (
            <div className="h-[250px] rounded-xl border border-dashed border-[#E5E7EB] dark:border-white/15 flex items-center justify-center p-6 text-center text-xs text-[#64748B]">
              {isUr
                ? 'کسٹمر آرڈرز موصول ہونے پر کیٹیگری کے لحاظ سے فروخت خود بخود ظاہر ہو گی۔'
                : 'Category sales breakdown will populate automatically as customer orders arrive.'}
            </div>
          ) : (
            <div className="h-[250px] w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topCategoriesData}
                  layout="vertical"
                  margin={{ top: 8, right: 14, left: 6, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" opacity={0.45} horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 10, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(val) => (val >= 1000 ? `${Math.round(val / 1000)}k` : String(val))}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={92}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    content={({ active, payload }: any) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const row = payload[0]?.payload;
                      return (
                        <div className="rounded-lg bg-white dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/15 px-3 py-2 shadow-md text-xs space-y-0.5">
                          <p className="font-semibold text-[#1E242B] dark:text-white">{row?.name}</p>
                          <p className="font-mono-tabular text-[#6366F1]">
                            Units Sold: {row?.units ?? 0}
                          </p>
                          <p className="font-mono-tabular text-[#F06A28]">
                            Revenue: PKR {Number(row?.revenue || 0).toLocaleString()}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="revenue" radius={[0, 6, 6, 0]} maxBarSize={22}>
                    {topCategoriesData.map((entry, idx) => (
                      <Cell
                        key={entry.categorySlug}
                        fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
