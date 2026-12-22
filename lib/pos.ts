import { sql, withTransaction, type Queryable } from "./db";

export type PaymentMethod = "cash" | "instapay" | "card";

export type Product = {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  priceEgp: number;
  stock: number;
  kind: "perfume" | "addon";
};

export type SaleLineInput = { productId: number; qty: number };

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

type SettingsRow = {
  opening_cash_egp: number;
  stock_opened: boolean;
  prices_confirmed: boolean;
};

function mapProduct(row: ProductRow): Product {
  return {
    id: row.id,
    slug: row.slug,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    priceEgp: row.price_egp,
    stock: row.stock,
    kind: row.kind,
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

export async function snapshot() {
  const [products, settings, totals, recent] = await Promise.all([
    sql<ProductRow>("select id, slug, name_ar, name_en, price_egp, stock, kind from products order by sort_order"),
    sql<SettingsRow>("select opening_cash_egp, stock_opened, prices_confirmed from event_settings where id = 1"),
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
    products: products.map(mapProduct),
    settings: {
      openingCashEgp: openingCash,
      stockOpened: settings[0]?.stock_opened ?? false,
      pricesConfirmed: settings[0]?.prices_confirmed ?? false,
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
    qty: number;
    unit_price_egp: number;
    line_total_egp: number;
  }>(
    `select l.product_id, p.name_ar, l.qty, l.unit_price_egp, l.line_total_egp
     from sale_lines l join products p on p.id = l.product_id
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
    const productId = asInt((line as SaleLineInput).productId);
    const qty = asInt((line as SaleLineInput).qty);
    if (productId <= 0 || qty <= 0 || qty > 50) throw new PosError("الكمية لازم تكون بين 1 و 50.");
    merged.set(productId, (merged.get(productId) ?? 0) + qty);
  }
  return [...merged.entries()].map(([productId, qty]) => ({ productId, qty }));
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
      "select opening_cash_egp, stock_opened, prices_confirmed from event_settings where id = 1 for update",
    );
    if (!settings.rows[0]?.stock_opened) {
      throw new PosError("عدّي المخزون الأول قبل أي بيع.", 409);
    }

    const ids = lines.map((line) => line.productId).sort((a, b) => a - b);
    const locked = await tx.query<ProductRow>(
      `select id, slug, name_ar, name_en, price_egp, stock, kind
       from products where id = any($1::int[]) order by id for update`,
      [ids],
    );
    if (locked.rows.length !== ids.length) throw new PosError("في صنف مش موجود.");

    const byId = new Map(locked.rows.map((row) => [row.id, row]));
    let total = 0;
    for (const line of lines) {
      const product = byId.get(line.productId);
      if (!product) throw new PosError("في صنف مش موجود.");
      if (product.stock < line.qty) {
        throw new PosError(`${product.name_ar}: المتاح ${product.stock} فقط.`, 409);
      }
      total += product.price_egp * line.qty;
    }

    const sale = await tx.query<{ id: number }>(
      `insert into sales (request_id, cashier_label, viewer_sub, payment_method, total_egp, status)
       values ($1, $2, $3, $4, $5, 'paid') returning id`,
      [requestId, cashierLabel, input.viewerSub, paymentMethod, total],
    );
    const saleId = sale.rows[0].id;

    for (const line of lines) {
      const product = byId.get(line.productId)!;
      const updated = await tx.query<{ stock: number }>(
        `update products set stock = stock - $2 where id = $1 and stock >= $2 returning stock`,
        [product.id, line.qty],
      );
      if (!updated.rows[0]) {
        throw new PosError(`${product.name_ar}: الكمية خلصت قبل ما البيع يتسجل.`, 409);
      }
      await tx.query(
        `insert into sale_lines (sale_id, product_id, qty, unit_price_egp, line_total_egp)
         values ($1, $2, $3, $4, $5)`,
        [saleId, product.id, line.qty, product.price_egp, product.price_egp * line.qty],
      );
      await tx.query(
        `insert into stock_movements (product_id, delta, reason, sale_id, actor_label)
         values ($1, $2, 'sale', $3, $4)`,
        [product.id, -line.qty, saleId, cashierLabel],
      );
    }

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

    const lines = await tx.query<{ product_id: number; qty: number }>(
      "select product_id, qty from sale_lines where sale_id = $1 order by product_id",
      [saleId],
    );
    const ids = lines.rows.map((line) => line.product_id);
    await tx.query("select id from products where id = any($1::int[]) order by id for update", [ids]);

    for (const line of lines.rows) {
      await tx.query("update products set stock = stock + $2 where id = $1", [line.product_id, line.qty]);
      await tx.query(
        `insert into stock_movements (product_id, delta, reason, sale_id, actor_label)
         values ($1, $2, 'return', $3, $4)`,
        [line.product_id, line.qty, saleId, label],
      );
    }

    await tx.query("update sales set status = 'returned', returned_at = now() where id = $1", [saleId]);
    return { saleId };
  });
}

async function salesExist(tx: Queryable): Promise<boolean> {
  const rows = await tx.query<{ n: string }>("select count(*)::text as n from sales");
  return Number(rows.rows[0]?.n ?? 0) > 0;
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
  const counts = input.counts;
  const prices = input.prices;
  if (!Array.isArray(counts) || !Array.isArray(prices)) {
    throw new PosError("عدّ المخزون والأسعار الأول.");
  }

  return withTransaction(async (tx) => {
    await tx.query("select id from event_settings where id = 1 for update");
    if (await salesExist(tx)) {
      throw new PosError("البيع بدأ. عدّلي الكمية من تسوية المخزون.", 409);
    }

    const products = await tx.query<ProductRow>(
      "select id, slug, name_ar, name_en, price_egp, stock, kind from products order by id for update",
    );
    const countById = new Map<number, number>();
    const priceById = new Map<number, number>();
    for (const row of counts) {
      if (!row || typeof row !== "object") throw new PosError("عدّ المخزون مش مفهوم.");
      const productId = asInt((row as { productId: number }).productId);
      const qty = asInt((row as { qty: number }).qty);
      if (qty < 0 || qty > 100000) throw new PosError("كمية المخزون غير صحيحة.");
      countById.set(productId, qty);
    }
    for (const row of prices) {
      if (!row || typeof row !== "object") throw new PosError("الأسعار مش مفهومة.");
      const productId = asInt((row as { productId: number }).productId);
      const price = asInt((row as { priceEgp: number }).priceEgp);
      if (price < 0 || price > 100000) throw new PosError("السعر غير صحيح.");
      priceById.set(productId, price);
    }

    for (const product of products.rows) {
      if (!countById.has(product.id) || !priceById.has(product.id)) {
        throw new PosError(`ناقص عدّ أو سعر ${product.name_ar}.`);
      }
      const qty = countById.get(product.id)!;
      const price = input.allowPriceChange ? priceById.get(product.id)! : product.price_egp;
      await tx.query("update products set stock = $2, price_egp = $3 where id = $1", [product.id, qty, price]);
      await tx.query(
        `insert into stock_movements (product_id, delta, reason, note, actor_label)
         values ($1, $2, 'opening', 'جرد بداية الإيفينت', $3)`,
        [product.id, qty - product.stock, label],
      );
    }

    await tx.query(
      `update event_settings
       set opening_cash_egp = $1, stock_opened = true, prices_confirmed = true, updated_at = now()
       where id = 1`,
      [openingCash],
    );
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

export async function updatePrice(input: { productId: unknown; priceEgp: unknown }) {
  const productId = asInt(input.productId);
  const price = asInt(input.priceEgp);
  if (productId <= 0) throw new PosError("الصنف مش موجود.", 404);
  if (price < 0 || price > 100000) throw new PosError("السعر غير صحيح.");
  const rows = await sql<{ id: number }>(
    "update products set price_egp = $2 where id = $1 returning id",
    [productId, price],
  );
  if (!rows[0]) throw new PosError("الصنف مش موجود.", 404);
  return { ok: true, priceEgp: price };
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
    if (stock > 0) {
      await tx.query(
        `insert into stock_movements (product_id, delta, reason, note, actor_label)
         values ($1, $2, 'adjust', 'إضافة صنف جديد', $3)`,
        [product.id, stock, label],
      );
    }
    return mapProduct(product);
  });
}

export async function adjustStock(input: {
  cashierLabel: unknown;
  productId: unknown;
  newQty: unknown;
  note: unknown;
}) {
  const label = cleanLabel(input.cashierLabel);
  const productId = asInt(input.productId);
  const newQty = asInt(input.newQty);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 160) : "";
  if (newQty < 0 || newQty > 100000) throw new PosError("الكمية الجديدة غير صحيحة.");
  if (note.length < 3) throw new PosError("اكتبي سبب التسوية.");

  return withTransaction(async (tx) => {
    const settings = await tx.query<SettingsRow>(
      "select stock_opened from event_settings where id = 1 for update",
    );
    if (!settings.rows[0]?.stock_opened) throw new PosError("اعملي جرد البداية الأول.", 409);
    const products = await tx.query<ProductRow>(
      "select id, name_ar, stock from products where id = $1 for update",
      [productId],
    );
    const product = products.rows[0];
    if (!product) throw new PosError("الصنف مش موجود.", 404);
    const delta = newQty - product.stock;
    if (delta === 0) return { ok: true, delta: 0 };
    await tx.query("update products set stock = $2 where id = $1", [productId, newQty]);
    await tx.query(
      `insert into stock_movements (product_id, delta, reason, note, actor_label)
       values ($1, $2, 'adjust', $3, $4)`,
      [productId, delta, note, label],
    );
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
  const counts = input.counts;
  if (!Array.isArray(counts)) throw new PosError("عدّ الزجاجات الأول.");

  const current = await snapshot();
  return withTransaction(async (tx) => {
    await tx.query(
      `insert into cash_counts (counted_cash_egp, expected_cash_egp, note, actor_label)
       values ($1, $2, $3, $4)`,
      [countedCash, current.money.expectedCashEgp, note, label],
    );
    const products = await tx.query<ProductRow>("select id, stock from products order by id for update");
    const byId = new Map<number, number>();
    for (const row of counts) {
      if (!row || typeof row !== "object") throw new PosError("عدّ المخزون مش مفهوم.");
      byId.set(asInt((row as { productId: number }).productId), asInt((row as { qty: number }).qty));
    }
    for (const product of products.rows) {
      const counted = byId.get(product.id);
      if (counted === undefined || counted < 0) throw new PosError("عدّ كل الأصناف قبل الإقفال.");
      await tx.query(
        `insert into stock_counts (product_id, counted_qty, system_qty, actor_label)
         values ($1, $2, $3, $4)`,
        [product.id, counted, product.stock, label],
      );
    }
    return {
      expectedCashEgp: current.money.expectedCashEgp,
      countedCashEgp: countedCash,
      cashDiffEgp: countedCash - current.money.expectedCashEgp,
    };
  });
}
