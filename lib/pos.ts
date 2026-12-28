import { sql, withTransaction, type Queryable } from "./db";

export type PaymentMethod = "cash" | "instapay" | "card";

export type Variant = {
  id: number;
  productId: number;
  sizeLabel: string;
  priceEgp: number;
  stock: number;
};

export type Product = {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  priceEgp: number;
  stock: number;
  kind: "perfume" | "addon";
  variants: Variant[];
};

export type SaleLineInput = { variantId: number; qty: number };

export class PosError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

type ProductRow = {
  id: number;
  slug: string;
  name_ar: string;
  name_en: string;
  price_egp: number;
  stock: number;
  kind: "perfume" | "addon";
};

type VariantRow = {
  id: number;
  product_id: number;
  size_label: string;
  price_egp: number;
  stock: number;
};

type SettingsRow = {
  opening_cash_egp: number;
  stock_opened: boolean;
  prices_confirmed: boolean;
  sizes_counted: boolean;
};

const PERFUME_SIZES = ["3 مل", "10 مل", "20 مل", "30 مل", "50 مل"];

function mapVariant(row: VariantRow): Variant {
  return {
    id: row.id,
    productId: row.product_id,
    sizeLabel: row.size_label,
    priceEgp: row.price_egp,
    stock: row.stock,
  };
}

function mapProduct(row: ProductRow, variants: Variant[]): Product {
  const stock = variants.reduce((sum, variant) => sum + variant.stock, 0);
  const sellable = variants.filter((variant) => variant.stock > 0);
  const priced = sellable.length ? sellable : variants;
  const priceEgp = priced.length ? Math.min(...priced.map((variant) => variant.priceEgp)) : row.price_egp;
  return {
    id: row.id,
    slug: row.slug,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    priceEgp,
    stock,
    kind: row.kind,
    variants,
  };
}

function asInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n)) throw new PosError("الرقم لازم يكون صحيح.");
  return n;
}

export function cleanLabel(value: unknown): string {
  const label = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (label.length < 2 || label.length > 40) {
    throw new PosError("اكتبي اسم الكاشير من حرفين لـ 40 حرف.");
  }
  return label;
}

async function syncProduct(tx: Queryable, productId: number) {
  await tx.query(
    `update products
     set stock = coalesce((select sum(stock) from product_variants where product_id = $1), 0),
         price_egp = coalesce((select min(price_egp) from product_variants where product_id = $1), price_egp)
     where id = $1`,
    [productId],
  );
}

function readCounts(counts: unknown): Map<number, number> {
  if (!Array.isArray(counts)) throw new PosError("عدّ المخزون الأول.");
  const countById = new Map<number, number>();
  for (const row of counts) {
    if (!row || typeof row !== "object") throw new PosError("عدّ المخزون مش مفهوم.");
    const variantId = asInt((row as { variantId: number }).variantId);
    const qty = asInt((row as { qty: number }).qty);
    if (variantId <= 0) throw new PosError("عدّ المخزون مش مفهوم.");
    if (qty < 0 || qty > 100000) throw new PosError("كمية المخزون غير صحيحة.");
    countById.set(variantId, qty);
  }
  return countById;
}

function readPrices(prices: unknown): Map<number, number> {
  if (!Array.isArray(prices)) throw new PosError("الأسعار مش مفهومة.");
  const priceById = new Map<number, number>();
  for (const row of prices) {
    if (!row || typeof row !== "object") throw new PosError("الأسعار مش مفهومة.");
    const variantId = asInt((row as { variantId: number }).variantId);
    const price = asInt((row as { priceEgp: number }).priceEgp);
    if (variantId <= 0) throw new PosError("الأسعار مش مفهومة.");
    if (price < 0 || price > 100000) throw new PosError("السعر غير صحيح.");
    priceById.set(variantId, price);
  }
  return priceById;
}

export async function snapshot() {
  const [products, variants, settings, totals, recent] = await Promise.all([
    sql<ProductRow>("select id, slug, name_ar, name_en, price_egp, stock, kind from products order by sort_order"),
    sql<VariantRow>(
      "select id, product_id, size_label, price_egp, stock from product_variants order by product_id, sort_order, id",
    ),
    sql<SettingsRow>(
      "select opening_cash_egp, stock_opened, prices_confirmed, sizes_counted from event_settings where id = 1",
    ),
    sql<{
      payment_method: PaymentMethod;
      status: string;
      total_egp: string | number;
      sales_count: string | number;
    }>(
      `select payment_method, status, coalesce(sum(total_egp), 0) as total_egp, count(*) as sales_count
       from sales group by payment_method, status`,
    ),
    sql<{
      id: number;
      cashier_label: string;
      payment_method: PaymentMethod;
      total_egp: number;
      status: string;
      created_at: string;
    }>(
      `select id, cashier_label, payment_method, total_egp, status, created_at
       from sales order by id desc limit 40`,
    ),
  ]);

  const variantsByProduct = new Map<number, Variant[]>();
  for (const row of variants) {
    const list = variantsByProduct.get(row.product_id) ?? [];
    list.push(mapVariant(row));
    variantsByProduct.set(row.product_id, list);
  }

  const paid = { cash: 0, instapay: 0, card: 0, count: 0 };
  const returned = { cash: 0, instapay: 0, card: 0, count: 0 };
  for (const row of totals) {
    const bucket = row.status === "returned" ? returned : paid;
    bucket[row.payment_method] += Number(row.total_egp);
    bucket.count += Number(row.sales_count);
  }

  const openingCash = settings[0]?.opening_cash_egp ?? 0;
  // Returned invoices already left the paid totals, so cash and net sales use paid only.
  const expectedCash = openingCash + paid.cash;

  return {
    products: products.map((row) => mapProduct(row, variantsByProduct.get(row.id) ?? [])),
    settings: {
      openingCashEgp: openingCash,
      stockOpened: settings[0]?.stock_opened ?? false,
      pricesConfirmed: settings[0]?.prices_confirmed ?? false,
      sizesCounted: settings[0]?.sizes_counted ?? false,
    },
    money: {
      openingCashEgp: openingCash,
      paid,
      returned,
      expectedCashEgp: expectedCash,
      netSalesEgp: paid.cash + paid.instapay + paid.card,
    },
    recentSales: recent.map((sale) => ({
      id: sale.id,
      cashierLabel: sale.cashier_label,
      paymentMethod: sale.payment_method,
      totalEgp: sale.total_egp,
      status: sale.status,
      createdAt: sale.created_at,
    })),
    updatedAt: new Date().toISOString(),
  };
}

const cairoDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const cairoHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" });

export async function dailySales() {
  const [sales, lines] = await Promise.all([
    sql<{
      id: number;
      cashier_label: string;
      payment_method: PaymentMethod;
      total_egp: number;
      status: "paid" | "returned";
      created_at: string | Date;
      returned_at: string | Date | null;
    }>(
      `select id, cashier_label, payment_method, total_egp, status, created_at, returned_at
       from sales order by created_at desc, id desc`,
    ),
    sql<{ sale_id: number; name_ar: string; size_label: string | null; qty: number; line_total_egp: number }>(
      `select l.sale_id, p.name_ar, v.size_label, l.qty, l.line_total_egp
       from sale_lines l
       join products p on p.id = l.product_id
       left join product_variants v on v.id = l.variant_id
       order by l.id`,
    ),
  ]);

  const itemsBySale = new Map<number, { name: string; size: string | null; qty: number; totalEgp: number }[]>();
  for (const line of lines) {
    const list = itemsBySale.get(line.sale_id) ?? [];
    list.push({
      name: line.name_ar,
      size: line.size_label === "قطعة" ? null : line.size_label,
      qty: Number(line.qty),
      totalEgp: Number(line.line_total_egp),
    });
    itemsBySale.set(line.sale_id, list);
  }

  return {
    sales: sales.map((sale) => {
      const created = new Date(sale.created_at);
      return {
        id: sale.id,
        day: cairoDay.format(created),
        hour: Number(cairoHour.format(created)),
        createdAt: created.toISOString(),
        returnedAt: sale.returned_at ? new Date(sale.returned_at).toISOString() : null,
        cashierLabel: sale.cashier_label,
        paymentMethod: sale.payment_method,
        totalEgp: Number(sale.total_egp),
        status: sale.status,
        items: itemsBySale.get(sale.id) ?? [],
      };
    }),
    updatedAt: new Date().toISOString(),
  };
}

export async function saleDetails(saleId: number) {
  const sales = await sql<{
    id: number;
    cashier_label: string;
    payment_method: PaymentMethod;
    total_egp: number;
    status: string;
    created_at: string;
  }>("select id, cashier_label, payment_method, total_egp, status, created_at from sales where id = $1", [saleId]);
  if (!sales[0]) throw new PosError("الفاتورة مش موجودة.", 404);
  const lines = await sql<{
    product_id: number;
    name_ar: string;
    size_label: string | null;
    qty: number;
    unit_price_egp: number;
    line_total_egp: number;
  }>(
    `select l.product_id, p.name_ar, v.size_label, l.qty, l.unit_price_egp, l.line_total_egp
     from sale_lines l
     join products p on p.id = l.product_id
     left join product_variants v on v.id = l.variant_id
     where l.sale_id = $1 order by l.id`,
    [saleId],
  );
  return { sale: sales[0], lines };
}

function normalizeLines(lines: unknown): SaleLineInput[] {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 30) {
    throw new PosError("السلة فاضية أو فيها أصناف كتير.");
  }
  const merged = new Map<number, number>();
  for (const line of lines) {
    if (!line || typeof line !== "object") throw new PosError("سطر البيع مش مفهوم.");
    const variantId = asInt((line as SaleLineInput).variantId);
    const qty = asInt((line as SaleLineInput).qty);
    if (variantId <= 0 || qty <= 0 || qty > 50) throw new PosError("الكمية لازم تكون بين 1 و 50.");
    merged.set(variantId, (merged.get(variantId) ?? 0) + qty);
  }
  return [...merged.entries()].map(([variantId, qty]) => ({ variantId, qty }));
}

export async function createSale(input: {
  requestId: unknown;
  cashierLabel: unknown;
  paymentMethod: unknown;
  lines: unknown;
  viewerSub: string;
}) {
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new PosError("طلب البيع ناقص رقم التأكيد.");
  const cashierLabel = cleanLabel(input.cashierLabel);
  const paymentMethod = input.paymentMethod;
  if (paymentMethod !== "cash" && paymentMethod !== "instapay" && paymentMethod !== "card") {
    throw new PosError("اختاري طريقة الدفع.");
  }
  const lines = normalizeLines(input.lines);

  return withTransaction(async (tx) => {
    const existing = await tx.query<{ id: number }>("select id from sales where request_id = $1", [requestId]);
    if (existing.rows[0]) {
      return { saleId: existing.rows[0].id, replayed: true };
    }

    const settings = await tx.query<SettingsRow>(
      "select opening_cash_egp, stock_opened, prices_confirmed, sizes_counted from event_settings where id = 1 for update",
    );
    if (!settings.rows[0]?.stock_opened || !settings.rows[0]?.sizes_counted) {
      throw new PosError("عدّي المخزون الأول قبل أي بيع.", 409);
    }

    const ids = lines.map((line) => line.variantId).sort((a, b) => a - b);
    const locked = await tx.query<VariantRow & { name_ar: string }>(
      `select v.id, v.product_id, v.size_label, v.price_egp, v.stock, p.name_ar
       from product_variants v
       join products p on p.id = v.product_id
       where v.id = any($1::int[])
       order by v.id
       for update`,
      [ids],
    );
    if (locked.rows.length !== ids.length) throw new PosError("في مقاس مش موجود.");

    const byId = new Map(locked.rows.map((row) => [row.id, row]));
    let total = 0;
    for (const line of lines) {
      const variant = byId.get(line.variantId);
      if (!variant) throw new PosError("في مقاس مش موجود.");
      if (variant.stock < line.qty) {
        throw new PosError(`${variant.name_ar} ${variant.size_label}: المتاح ${variant.stock} فقط.`, 409);
      }
      total += variant.price_egp * line.qty;
    }

    const sale = await tx.query<{ id: number }>(
      `insert into sales (request_id, cashier_label, viewer_sub, payment_method, total_egp, status)
       values ($1, $2, $3, $4, $5, 'paid') returning id`,
      [requestId, cashierLabel, input.viewerSub, paymentMethod, total],
    );
    const saleId = sale.rows[0].id;

    const touched = new Set<number>();
    for (const line of lines) {
      const variant = byId.get(line.variantId)!;
      const updated = await tx.query<{ stock: number }>(
        `update product_variants set stock = stock - $2 where id = $1 and stock >= $2 returning stock`,
        [variant.id, line.qty],
      );
      if (!updated.rows[0]) {
        throw new PosError(`${variant.name_ar} ${variant.size_label}: الكمية خلصت قبل ما البيع يتسجل.`, 409);
      }
      await tx.query(
        `insert into sale_lines (sale_id, product_id, variant_id, qty, unit_price_egp, line_total_egp)
         values ($1, $2, $3, $4, $5, $6)`,
        [saleId, variant.product_id, variant.id, line.qty, variant.price_egp, variant.price_egp * line.qty],
      );
      await tx.query(
        `insert into stock_movements (product_id, variant_id, delta, reason, sale_id, actor_label)
         values ($1, $2, $3, 'sale', $4, $5)`,
        [variant.product_id, variant.id, -line.qty, saleId, cashierLabel],
      );
      touched.add(variant.product_id);
    }
    for (const productId of touched) await syncProduct(tx, productId);

    return { saleId, replayed: false, totalEgp: total };
  });
}

export async function returnSale(saleId: number, cashierLabel: unknown) {
  const label = cleanLabel(cashierLabel);
  if (!Number.isInteger(saleId) || saleId <= 0) throw new PosError("رقم الفاتورة غلط.");

  return withTransaction(async (tx) => {
    const sales = await tx.query<{ id: number; status: string }>(
      "select id, status from sales where id = $1 for update",
      [saleId],
    );
    const sale = sales.rows[0];
    if (!sale) throw new PosError("الفاتورة مش موجودة.", 404);
    if (sale.status === "returned") throw new PosError("الفاتورة دي مترجعة قبل كده.", 409);

    const lines = await tx.query<{ product_id: number; variant_id: number | null; qty: number }>(
      "select product_id, variant_id, qty from sale_lines where sale_id = $1 order by product_id, variant_id",
      [saleId],
    );

    const touched = new Set<number>();
    for (const line of lines.rows) {
      let variantId = line.variant_id;
      if (!variantId) {
        const fallback = await tx.query<{ id: number }>(
          `select id from product_variants
           where product_id = $1
           order by case when size_label = '50 مل' then 0 else 1 end, sort_order, id
           limit 1
           for update`,
          [line.product_id],
        );
        variantId = fallback.rows[0]?.id ?? null;
      } else {
        await tx.query("select id from product_variants where id = $1 for update", [variantId]);
      }
      if (!variantId) throw new PosError("مقاس الفاتورة مش موجود.");
      await tx.query("update product_variants set stock = stock + $2 where id = $1", [variantId, line.qty]);
      await tx.query(
        `insert into stock_movements (product_id, variant_id, delta, reason, sale_id, actor_label)
         values ($1, $2, $3, 'return', $4, $5)`,
        [line.product_id, variantId, line.qty, saleId, label],
      );
      touched.add(line.product_id);
    }
    for (const productId of touched) await syncProduct(tx, productId);

    await tx.query("update sales set status = 'returned', returned_at = now() where id = $1", [saleId]);
    return { saleId };
  });
}

async function salesExist(tx: Queryable): Promise<boolean> {
  const rows = await tx.query<{ n: string }>("select count(*)::text as n from sales");
  return Number(rows.rows[0]?.n ?? 0) > 0;
}

async function variantSalesExist(tx: Queryable): Promise<boolean> {
  const rows = await tx.query<{ n: string }>(
    "select count(*)::text as n from sale_lines where variant_id is not null",
  );
  return Number(rows.rows[0]?.n ?? 0) > 0;
}

async function applyCounts(
  tx: Queryable,
  label: string,
  counts: Map<number, number>,
  prices: Map<number, number> | null,
  reason: "opening" | "adjust",
  note: string,
) {
  const variants = await tx.query<VariantRow & { name_ar: string }>(
    `select v.id, v.product_id, v.size_label, v.price_egp, v.stock, p.name_ar
     from product_variants v
     join products p on p.id = v.product_id
     order by v.id
     for update`,
  );
  const touched = new Set<number>();
  for (const variant of variants.rows) {
    if (!counts.has(variant.id)) {
      throw new PosError(`ناقص عدّ ${variant.name_ar} ${variant.size_label}.`);
    }
    if (prices && !prices.has(variant.id)) {
      throw new PosError(`ناقص سعر ${variant.name_ar} ${variant.size_label}.`);
    }
    const qty = counts.get(variant.id)!;
    const price = prices ? prices.get(variant.id)! : variant.price_egp;
    const delta = qty - variant.stock;
    if (delta !== 0 || price !== variant.price_egp) {
      await tx.query("update product_variants set stock = $2, price_egp = $3 where id = $1", [
        variant.id,
        qty,
        price,
      ]);
    }
    if (delta !== 0) {
      await tx.query(
        `insert into stock_movements (product_id, variant_id, delta, reason, note, actor_label)
         values ($1, $2, $3, $4, $5, $6)`,
        [variant.product_id, variant.id, delta, reason, note, label],
      );
    }
    touched.add(variant.product_id);
  }
  for (const productId of touched) await syncProduct(tx, productId);
}

export async function openStock(input: {
  cashierLabel: unknown;
  openingCashEgp: unknown;
  counts: unknown;
  prices: unknown;
  allowPriceChange?: boolean;
}) {
  const label = cleanLabel(input.cashierLabel);
  const openingCash = asInt(input.openingCashEgp);
  if (openingCash < 0 || openingCash > 1_000_000) throw new PosError("عهدة الكاشير غير صحيحة.");
  const counts = readCounts(input.counts);
  const prices = input.allowPriceChange ? readPrices(input.prices) : null;

  return withTransaction(async (tx) => {
    await tx.query("select id from event_settings where id = 1 for update");
    const settings = await tx.query<SettingsRow>(
      "select opening_cash_egp, stock_opened, prices_confirmed, sizes_counted from event_settings where id = 1",
    );
    if (settings.rows[0]?.stock_opened) {
      throw new PosError("الجرد اتعمل قبل كده. عدّي المقاسات من خانة جرد المقاسات.", 409);
    }
    if (await salesExist(tx)) {
      throw new PosError("البيع بدأ. عدّلي الكمية من تسوية المخزون.", 409);
    }

    await applyCounts(tx, label, counts, prices, "opening", "جرد بداية الإيفينت");
    await tx.query(
      `update event_settings
       set opening_cash_egp = $1, stock_opened = true, prices_confirmed = true, sizes_counted = true, updated_at = now()
       where id = 1`,
      [openingCash],
    );
    return { ok: true };
  });
}

export async function countSizes(input: {
  cashierLabel: unknown;
  counts: unknown;
  prices: unknown;
  allowPriceChange?: boolean;
}) {
  const label = cleanLabel(input.cashierLabel);
  const counts = readCounts(input.counts);
  const prices = input.allowPriceChange ? readPrices(input.prices) : null;

  return withTransaction(async (tx) => {
    await tx.query("select id from event_settings where id = 1 for update");
    const settings = await tx.query<SettingsRow>(
      "select opening_cash_egp, stock_opened, prices_confirmed, sizes_counted from event_settings where id = 1",
    );
    if (!settings.rows[0]?.stock_opened) throw new PosError("اعملي جرد البداية الأول.", 409);
    if (settings.rows[0]?.sizes_counted) throw new PosError("جرد المقاسات اتسجل. عدّلي الكمية من التسوية.", 409);
    if (await variantSalesExist(tx)) {
      throw new PosError("البيع بالمقاسات بدأ. عدّلي الكمية من تسوية المخزون.", 409);
    }

    await applyCounts(tx, label, counts, prices, "opening", "جرد مقاسات الإيفينت");
    await tx.query("update event_settings set sizes_counted = true, updated_at = now() where id = 1");
    return { ok: true };
  });
}

function cleanName(value: unknown, label: string): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 60) throw new PosError(`${label} لازم يكون من حرفين لـ 60 حرف.`);
  return name;
}

function slugFrom(nameEn: string): string {
  const slug = nameEn
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "item";
}

export async function updatePrice(input: { variantId: unknown; priceEgp: unknown }) {
  const variantId = asInt(input.variantId);
  const price = asInt(input.priceEgp);
  if (variantId <= 0) throw new PosError("المقاس مش موجود.", 404);
  if (price < 0 || price > 100000) throw new PosError("السعر غير صحيح.");
  return withTransaction(async (tx) => {
    const rows = await tx.query<{ product_id: number }>(
      "update product_variants set price_egp = $2 where id = $1 returning product_id",
      [variantId, price],
    );
    const productId = rows.rows[0]?.product_id;
    if (!productId) throw new PosError("المقاس مش موجود.", 404);
    await syncProduct(tx, productId);
    return { ok: true, priceEgp: price };
  });
}

export async function addProduct(input: {
  nameAr: unknown;
  nameEn: unknown;
  priceEgp: unknown;
  stock: unknown;
  kind: unknown;
  cashierLabel: unknown;
}) {
  const nameAr = cleanName(input.nameAr, "الاسم العربي");
  const nameEn = cleanName(input.nameEn, "الاسم الإنجليزي");
  const price = asInt(input.priceEgp);
  const stock = asInt(input.stock);
  const kind = input.kind === "addon" ? "addon" : input.kind === "perfume" ? "perfume" : "";
  const rawLabel = typeof input.cashierLabel === "string" ? input.cashierLabel.trim() : "";
  const label = rawLabel.length >= 2 ? cleanLabel(rawLabel) : "أدمن";
  if (!kind) throw new PosError("اختاري نوع الصنف.");
  if (price < 0 || price > 100000) throw new PosError("السعر غير صحيح.");
  if (stock < 0 || stock > 100000) throw new PosError("كمية المخزون غير صحيحة.");

  return withTransaction(async (tx) => {
    const base = slugFrom(nameEn);
    let slug = base;
    for (let n = 2; n < 50; n += 1) {
      const existing = await tx.query<{ id: number }>("select id from products where slug = $1", [slug]);
      if (!existing.rows[0]) break;
      slug = `${base}-${n}`;
    }
    const taken = await tx.query<{ id: number }>("select id from products where slug = $1", [slug]);
    if (taken.rows[0]) throw new PosError("في صنف بنفس الاسم الإنجليزي.");
    const order = await tx.query<{ n: number }>("select coalesce(max(sort_order), 0) + 1 as n from products");
    const inserted = await tx.query<ProductRow>(
      `insert into products (slug, name_ar, name_en, price_egp, stock, kind, sort_order)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning id, slug, name_ar, name_en, price_egp, stock, kind`,
      [slug, nameAr, nameEn, price, stock, kind, order.rows[0]?.n ?? 1],
    );
    const product = inserted.rows[0];
    const sizes = kind === "perfume" ? PERFUME_SIZES : ["قطعة"];
    const variants: Variant[] = [];
    for (const [index, sizeLabel] of sizes.entries()) {
      const qty = kind === "perfume" ? (sizeLabel === "50 مل" ? stock : 0) : stock;
      const created = await tx.query<VariantRow>(
        `insert into product_variants (product_id, size_label, price_egp, stock, sort_order)
         values ($1, $2, $3, $4, $5)
         returning id, product_id, size_label, price_egp, stock`,
        [product.id, sizeLabel, price, qty, index + 1],
      );
      const variant = created.rows[0];
      variants.push(mapVariant(variant));
      if (qty > 0) {
        await tx.query(
          `insert into stock_movements (product_id, variant_id, delta, reason, note, actor_label)
           values ($1, $2, $3, 'adjust', 'إضافة صنف جديد', $4)`,
          [product.id, variant.id, qty, label],
        );
      }
    }
    await syncProduct(tx, product.id);
    return mapProduct({ ...product, stock, price_egp: price }, variants);
  });
}

export async function adjustStock(input: {
  cashierLabel: unknown;
  variantId: unknown;
  newQty: unknown;
  note: unknown;
}) {
  const label = cleanLabel(input.cashierLabel);
  const variantId = asInt(input.variantId);
  const newQty = asInt(input.newQty);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 160) : "";
  if (newQty < 0 || newQty > 100000) throw new PosError("الكمية الجديدة غير صحيحة.");
  if (note.length < 3) throw new PosError("اكتبي سبب التسوية.");

  return withTransaction(async (tx) => {
    const settings = await tx.query<SettingsRow>(
      "select stock_opened, sizes_counted from event_settings where id = 1 for update",
    );
    if (!settings.rows[0]?.stock_opened || !settings.rows[0]?.sizes_counted) {
      throw new PosError("اعملي جرد المقاسات الأول.", 409);
    }
    const variants = await tx.query<VariantRow>(
      "select id, product_id, size_label, price_egp, stock from product_variants where id = $1 for update",
      [variantId],
    );
    const variant = variants.rows[0];
    if (!variant) throw new PosError("المقاس مش موجود.", 404);
    const delta = newQty - variant.stock;
    if (delta === 0) return { ok: true, delta: 0 };
    await tx.query("update product_variants set stock = $2 where id = $1", [variantId, newQty]);
    await tx.query(
      `insert into stock_movements (product_id, variant_id, delta, reason, note, actor_label)
       values ($1, $2, $3, 'adjust', $4, $5)`,
      [variant.product_id, variantId, delta, note, label],
    );
    await syncProduct(tx, variant.product_id);
    return { ok: true, delta };
  });
}

export async function saveCloseCount(input: {
  cashierLabel: unknown;
  countedCashEgp: unknown;
  note: unknown;
  counts: unknown;
}) {
  const label = cleanLabel(input.cashierLabel);
  const countedCash = asInt(input.countedCashEgp);
  if (countedCash < 0 || countedCash > 10_000_000) throw new PosError("عدّ الكاش غير صحيح.");
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) : "";
  const counts = readCounts(input.counts);

  const current = await snapshot();
  return withTransaction(async (tx) => {
    await tx.query(
      `insert into cash_counts (counted_cash_egp, expected_cash_egp, note, actor_label)
       values ($1, $2, $3, $4)`,
      [countedCash, current.money.expectedCashEgp, note, label],
    );
    const variants = await tx.query<VariantRow>(
      "select id, product_id, size_label, price_egp, stock from product_variants order by id for update",
    );
    for (const variant of variants.rows) {
      const counted = counts.get(variant.id);
      if (counted === undefined || counted < 0) throw new PosError("عدّ كل المقاسات قبل الإقفال.");
      await tx.query(
        `insert into stock_counts (product_id, variant_id, counted_qty, system_qty, actor_label)
         values ($1, $2, $3, $4, $5)`,
        [variant.product_id, variant.id, counted, variant.stock, label],
      );
    }
    return {
      expectedCashEgp: current.money.expectedCashEgp,
      countedCashEgp: countedCash,
      cashDiffEgp: countedCash - current.money.expectedCashEgp,
    };
  });
}
