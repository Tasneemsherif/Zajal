"use client";

import { useEffect, useMemo, useState } from "react";
import { DailySales } from "./daily-sales";
import { egp, payLabel } from "./format";

type Variant = {
  id: number;
  productId: number;
  sizeLabel: string;
  priceEgp: number;
  stock: number;
};

type Product = {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  priceEgp: number;
  stock: number;
  kind: "perfume" | "addon";
  variants: Variant[];
};

type Snapshot = {
  products: Product[];
  settings: { openingCashEgp: number; stockOpened: boolean; pricesConfirmed: boolean; sizesCounted: boolean };
  money: {
    openingCashEgp: number;
    paid: { cash: number; instapay: number; card: number; count: number };
    returned: { cash: number; instapay: number; card: number; count: number };
    expectedCashEgp: number;
    netSalesEgp: number;
  };
  recentSales: {
    id: number;
    cashierLabel: string;
    paymentMethod: "cash" | "instapay" | "card";
    totalEgp: number;
    status: string;
    createdAt: string;
  }[];
  viewer: {
    name: string;
    simulated: boolean;
    stage: string;
    role: "owner" | "cashier";
    via: "identity" | "code";
    admin: boolean;
  };
  updatedAt: string;
};

type Tab = "sell" | "stock" | "money" | "daily" | "close" | "staff" | "admin";

function itemName(product: Product, variant: Variant) {
  return variant.sizeLabel === "قطعة" ? product.nameAr : `${product.nameAr} · ${variant.sizeLabel}`;
}

function plain(value: string) {
  return value.replace(/[\u064B-\u065F\u0670]/g, "").toLowerCase();
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "حصل خطأ.");
  return data as T;
}

export function CashierApp() {
  const [tab, setTab] = useState<Tab>("sell");
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [cashier, setCashier] = useState("");
  const [cart, setCart] = useState<Record<number, number>>({});
  const [pay, setPay] = useState<"cash" | "instapay" | "card">("cash");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState<Product | null>(null);
  const [openingCash, setOpeningCash] = useState("0");
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [countedCash, setCountedCash] = useState("");
  const [adjustId, setAdjustId] = useState<number | "">("");
  const [adjustQty, setAdjustQty] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [receipt, setReceipt] = useState("");
  const [staff, setStaff] = useState<{ id: number; email: string | null; role: "owner" | "cashier" }[]>([]);
  const [staffEmail, setStaffEmail] = useState("");
  const [gate, setGate] = useState<"loading" | "setup" | "waiting" | "locked" | "open">("loading");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [adminSecret, setAdminSecret] = useState("");
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [newNameAr, setNewNameAr] = useState("");
  const [newNameEn, setNewNameEn] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [newStock, setNewStock] = useState("0");
  const [newKind, setNewKind] = useState<"perfume" | "addon">("perfume");

  async function refresh() {
    const next = await api<Snapshot>("/api/snapshot");
    setData(next);
    const variants = next.products.flatMap((product) => product.variants);
    setCounts((current) => {
      const nextCounts = { ...current };
      for (const variant of variants) {
        if (nextCounts[variant.id] === undefined) nextCounts[variant.id] = String(variant.stock);
      }
      return nextCounts;
    });
    setPrices((current) => {
      const nextPrices = { ...current };
      for (const variant of variants) {
        if (nextPrices[variant.id] === undefined) nextPrices[variant.id] = String(variant.priceEgp);
      }
      return nextPrices;
    });
    setPriceDrafts((current) => {
      const nextDrafts = { ...current };
      for (const variant of variants) {
        if (nextDrafts[variant.id] === undefined) nextDrafts[variant.id] = String(variant.priceEgp);
      }
      return nextDrafts;
    });
    setOpeningCash((current) => (current === "0" ? String(next.settings.openingCashEgp) : current));
    if (next.viewer.role === "owner" && next.viewer.via === "identity") {
      const listed = await api<{ staff: { id: number; email: string | null; role: "owner" | "cashier" }[] }>("/api/staff");
      setStaff(listed.staff);
    }
    return next;
  }

  useEffect(() => {
    const saved = localStorage.getItem("zajal-cashier");
    if (saved) setCashier(saved);
    refresh()
      .then(() => setGate("open"))
      .catch(async () => {
        const access = await fetch("/api/access").then((response) => response.json()).catch(() => ({ configured: false, setupReady: false }));
        setGate(access.configured ? "locked" : access.setupReady ? "setup" : "waiting");
      });
  }, []);

  useEffect(() => {
    if (gate !== "open") return;
    const timer = setInterval(() => {
      refresh().catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [gate]);

  useEffect(() => {
    if (cashier.trim()) localStorage.setItem("zajal-cashier", cashier.trim());
  }, [cashier]);

  const products = data?.products ?? [];
  const catalog = products.flatMap((product) => product.variants.map((variant) => ({ product, variant })));
  const counting = !data?.settings.stockOpened || !data?.settings.sizesCounted;
  const visible = products.filter((product) => {
    const q = query.trim();
    if (!q) return true;
    return plain(product.nameAr).includes(plain(q)) || plain(product.nameEn).includes(plain(q));
  });

  const lines = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, qty]) => {
          const variantId = Number(id);
          for (const product of products) {
            const variant = product.variants.find((item) => item.id === variantId);
            if (variant) return { product, variant, qty };
          }
          return null;
        })
        .filter((line): line is { product: Product; variant: Variant; qty: number } => Boolean(line)),
    [cart, products],
  );
  const total = lines.reduce((sum, line) => sum + line.variant.priceEgp * line.qty, 0);

  function addVariant(variant: Variant) {
    setError("");
    setCart((current) => {
      const nextQty = (current[variant.id] ?? 0) + 1;
      if (nextQty > variant.stock) return current;
      return { ...current, [variant.id]: nextQty };
    });
    setPicking(null);
  }

  function chooseProduct(product: Product) {
    setError("");
    if (product.variants.length === 1) {
      addVariant(product.variants[0]);
      return;
    }
    setPicking(product);
  }

  function changeQty(variantId: number, qty: number) {
    setCart((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[variantId];
      else next[variantId] = qty;
      return next;
    });
  }

  function countPayload() {
    return catalog.map(({ variant }) => ({ variantId: variant.id, qty: Number(counts[variant.id] ?? 0) }));
  }

  function pricePayload() {
    return catalog.map(({ variant }) => ({ variantId: variant.id, priceEgp: Number(prices[variant.id] ?? variant.priceEgp) }));
  }

  async function checkout() {
    if (!data?.settings.stockOpened || !data.settings.sizesCounted) {
      setError("عدّي المخزون من تبويب الجرد قبل البيع.");
      setTab("stock");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const requestId = crypto.randomUUID();
    try {
      const result = await api<{ saleId: number; totalEgp: number }>("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          requestId,
          cashierLabel: cashier,
          paymentMethod: pay,
          lines: lines.map((line) => ({ variantId: line.variant.id, qty: line.qty })),
        }),
      });
      setCart({});
      setNotice("");
      setReceipt(`فاتورة ${result.saleId} اتسجلت بـ ${egp(result.totalEgp ?? total)}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "البيع متسجلش.");
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function saveOpening() {
    setBusy(true);
    setError("");
    try {
      const sizesOnly = Boolean(data?.settings.stockOpened);
      await api(sizesOnly ? "/api/stock/sizes" : "/api/stock/open", {
        method: "POST",
        body: JSON.stringify({
          cashierLabel: cashier,
          openingCashEgp: Number(openingCash),
          counts: countPayload(),
          prices: pricePayload(),
        }),
      });
      setNotice(sizesOnly ? "جرد المقاسات اتسجل. البيع فتح." : "الجرد اتسجل. كل الأجهزة هتشوف نفس الكميات.");
      setCounts({});
      setPrices({});
      await refresh();
      setTab("sell");
    } catch (err) {
      setError(err instanceof Error ? err.message : "الجرد متسجلش.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAdjust() {
    setBusy(true);
    setError("");
    try {
      await api("/api/stock/adjust", {
        method: "POST",
        body: JSON.stringify({
          cashierLabel: cashier,
          variantId: Number(adjustId),
          newQty: Number(adjustQty),
          note: adjustNote,
        }),
      });
      setNotice("التسوية اتسجلت.");
      setAdjustNote("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "التسوية متسجلتش.");
    } finally {
      setBusy(false);
    }
  }

  async function refund(saleId: number) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/sales/${saleId}/return`, {
        method: "POST",
        body: JSON.stringify({ cashierLabel: cashier }),
      });
      setReceipt("");
      setNotice(`فاتورة ${saleId} اترجعت، والكميات رجعت للمخزون.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "المرتجع متسجلش.");
    } finally {
      setBusy(false);
    }
  }

  async function addStaff() {
    setBusy(true);
    setError("");
    try {
      await api("/api/staff", { method: "POST", body: JSON.stringify({ email: staffEmail }) });
      setStaffEmail("");
      setNotice("الكاشير اتضاف. لازم يدخل بنفس الإيميل.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "الكاشير متضافش.");
    } finally {
      setBusy(false);
    }
  }

  async function removeStaff(id: number) {
    setBusy(true);
    setError("");
    try {
      await api("/api/staff", { method: "DELETE", body: JSON.stringify({ id }) });
      setNotice("الكاشير اتمسح.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "الكاشير متمسحش.");
    } finally {
      setBusy(false);
    }
  }

  async function closeDay() {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ cashDiffEgp: number; expectedCashEgp: number }>("/api/close", {
        method: "POST",
        body: JSON.stringify({
          cashierLabel: cashier,
          countedCashEgp: Number(countedCash),
          note: "",
          counts: countPayload(),
        }),
      });
      const diff = result.cashDiffEgp;
      setNotice(
        diff === 0
          ? "الكاش مطابق للنظام."
          : `فرق الكاش ${egp(diff)}. النظام كان مستني ${egp(result.expectedCashEgp)}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "الإقفال متسجلش.");
    } finally {
      setBusy(false);
    }
  }

  async function loginAdmin() {
    setBusy(true);
    setError("");
    try {
      await api("/api/admin", { method: "POST", body: JSON.stringify({ secret: adminSecret }) });
      setAdminSecret("");
      await refresh();
      setNotice("دخلتي كأدمن. تقدري تغيّري الأسعار وتضيفي أصناف.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "دخول الأدمن متسجلش.");
    } finally {
      setBusy(false);
    }
  }

  async function logoutAdmin() {
    setBusy(true);
    setError("");
    try {
      await api("/api/admin", { method: "DELETE" });
      await refresh();
      setNotice("خرجتي من الأدمن.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "الخروج متسجلش.");
    } finally {
      setBusy(false);
    }
  }

  async function savePrice(variantId: number) {
    setBusy(true);
    setError("");
    try {
      await api("/api/products/price", {
        method: "POST",
        body: JSON.stringify({ variantId, priceEgp: Number(priceDrafts[variantId] ?? 0) }),
      });
      setNotice("السعر اتغير.");
      setPriceDrafts((current) => {
        const next = { ...current };
        delete next[variantId];
        return next;
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "السعر متغيرش.");
    } finally {
      setBusy(false);
    }
  }

  async function createProduct() {
    setBusy(true);
    setError("");
    try {
      await api("/api/products", {
        method: "POST",
        body: JSON.stringify({
          nameAr: newNameAr,
          nameEn: newNameEn,
          priceEgp: Number(newPrice),
          stock: Number(newStock),
          kind: newKind,
          cashierLabel: cashier,
        }),
      });
      setNewNameAr("");
      setNewNameEn("");
      setNewPrice("");
      setNewStock("0");
      setNotice("الصنف اتضاف.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "الصنف متضافش.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode() {
    setBusy(true);
    setError("");
    try {
      await api("/api/access", { method: "POST", body: JSON.stringify({ code, secret }) });
      setCode("");
      setSecret("");
      await refresh();
      setGate("open");
    } catch (err) {
      setError(err instanceof Error ? err.message : "الكود متسجلش.");
    } finally {
      setBusy(false);
    }
  }

  if (gate !== "open") {
    return (
      <main className="shell">
        <header className="top">
          <div>
            <h1 className="brand">كاشير زجل</h1>
            <p className="sub">كل الأجهزة بتقرأ من نفس المخزون ونفس الفلوس.</p>
          </div>
        </header>
        {gate === "loading" ? <div className="banner">بيفتح الكاشير...</div> : null}
        {gate === "waiting" ? (
          <div className="banner warn">تسجيل كود الكاشير مستني سر صاحبة الحساب. بعد ما السر يتسجل، ارجعي للصفحة دي.</div>
        ) : null}
        {gate === "setup" || gate === "locked" ? (
          <section className="card panel">
            <h2>{gate === "setup" ? "تسجيل كود الكاشير" : "دخول الكاشير"}</h2>
            <p className="muted">
              {gate === "setup"
                ? "اكتبي سر صاحبة الحساب، وبعدين اختاري كود من 6 حروف على الأقل. الكاشيرات هيدخلوا بالكود ده."
                : "اكتبي كود الكاشير اللي اتسجل قبل كده."}
            </p>
            {error ? <div className="banner bad">{error}</div> : null}
            {gate === "setup" ? (
              <label className="field">
                سر صاحبة الحساب
                <input
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  type="password"
                  autoComplete="off"
                />
              </label>
            ) : null}
            <label className="field">
              كود الكاشير
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                type="password"
                autoComplete="off"
                placeholder="6 حروف على الأقل"
              />
            </label>
            <button
              className="primary wide"
              disabled={busy || code.trim().length < 6 || (gate === "setup" && secret.trim().length < 1)}
              onClick={submitCode}
            >
              {gate === "setup" ? "حفظ الكود وفتح الكاشير" : "دخول"}
            </button>
          </section>
        ) : null}
      </main>
    );
  }

  const pickingLive = picking ? products.find((product) => product.id === picking.id) ?? picking : null;

  return (
    <main className="shell">
      <header className="top">
        <div>
          <h1 className="brand">كاشير زجل</h1>
          <p className="sub">كل الأجهزة بتقرأ من نفس المخزون ونفس الفلوس.</p>
        </div>
        <label className="field">
          اسم الكاشير
          <input value={cashier} onChange={(event) => setCashier(event.target.value)} placeholder="مثلاً منى" />
        </label>
      </header>

      {data?.viewer.simulated ? (
        <div className="banner warn">المستخدم الظاهر هنا تجريبي على جهاز التطوير، مش تسجيل دخول حقيقي.</div>
      ) : null}
      {data?.viewer.stage === "preview" ? (
        <div className="banner warn">دي معاينة. البيع والجرد مقفولين هنا علشان داتا الإيفينت تفضل نظيفة.</div>
      ) : null}
      {!data?.settings.stockOpened || !data.settings.sizesCounted ? (
        <div className="banner warn">قبل البيع: عدّي كل مقاس من تبويب الجرد، واكتبي عهدة الكاش لو الجرد لسه ما اتعملش.</div>
      ) : null}
      {error ? <div className="banner bad">{error}</div> : null}
      {notice ? <div className="banner ok">{notice}</div> : null}
      {receipt ? <div className="banner ok receipt">{receipt}</div> : null}

      <nav className="tabs">
        {(
          [
            ["sell", "البيع"],
            ["stock", "الجرد والمخزون"],
            ["money", "الفواتير والفلوس"],
            ["daily", "المبيعات باليوم"],
            ["close", "إقفال اليوم"],
            ...(data?.viewer.role === "owner" && data.viewer.via === "identity" ? [["staff", "فريق الكاشير"] as const] : []),
            ["admin", "الأدمن"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id as Tab)}>
            {label}
          </button>
        ))}
      </nav>

      {tab === "sell" ? (
        <section className="grid">
          <div>
            <div className="field">
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="دوري على عطر" />
            </div>
            <div className="products">
              {visible.map((product) => (
                <button
                  key={product.id}
                  className="product"
                  disabled={!data?.settings.stockOpened || !data.settings.sizesCounted || product.stock <= 0 || busy}
                  onClick={() => chooseProduct(product)}
                >
                  <strong>{product.nameAr}</strong>
                  <span>
                    {product.nameEn} · {product.variants.length > 1 ? `من ${egp(product.priceEgp)}` : egp(product.priceEgp)}
                  </span>
                  <span className={`stock ${product.stock <= 2 ? "low" : ""}`}>
                    {product.stock <= 0 ? "خلص" : `متبقي ${product.stock}`}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <aside className="card cart">
            <h2>الفاتورة</h2>
            {lines.length === 0 ? <p className="muted">اضغطي العطر، وبعدين اختاري المقاس.</p> : null}
            {lines.map((line) => (
              <div className="line" key={line.variant.id}>
                <div>
                  <div>{itemName(line.product, line.variant)}</div>
                  <div className="muted">{egp(line.variant.priceEgp)}</div>
                </div>
                <div className="qty">
                  <button onClick={() => changeQty(line.variant.id, line.qty - 1)}>-</button>
                  <span>{line.qty}</span>
                  <button
                    onClick={() => changeQty(line.variant.id, line.qty + 1)}
                    disabled={line.qty >= line.variant.stock}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
            <div className="total">
              <span>الإجمالي</span>
              <strong>{egp(total)}</strong>
            </div>
            <div className="pays">
              {(["cash", "instapay", "card"] as const).map((method) => (
                <button key={method} className={`pay ${pay === method ? "active" : ""}`} onClick={() => setPay(method)}>
                  {payLabel[method]}
                </button>
              ))}
            </div>
            <button className="primary wide" disabled={busy || lines.length === 0 || cashier.trim().length < 2} onClick={checkout}>
              تأكيد البيع
            </button>
          </aside>
        </section>
      ) : null}

      {tab === "sell" ? (
        <div className="mobile-bar">
          <strong>{egp(total)}</strong>
          <button className="primary" disabled={busy || lines.length === 0 || cashier.trim().length < 2} onClick={checkout}>
            تأكيد البيع
          </button>
        </div>
      ) : null}

      {pickingLive ? (
        <div className="sheet" onClick={() => setPicking(null)}>
          <section className="card panel sheet-card" onClick={(event) => event.stopPropagation()}>
            <h2>{pickingLive.nameAr}</h2>
            <p className="muted">اختاري المقاس اللي العميل طلبه.</p>
            <div className="sizes">
              {pickingLive.variants.map((variant) => (
                <button
                  key={variant.id}
                  className="size"
                  disabled={variant.stock <= 0 || busy}
                  onClick={() => addVariant(variant)}
                >
                  <strong>{variant.sizeLabel}</strong>
                  <span>{egp(variant.priceEgp)}</span>
                  <span className={variant.stock <= 2 ? "low" : ""}>
                    {variant.stock <= 0 ? "خلص" : `متبقي ${variant.stock}`}
                  </span>
                </button>
              ))}
            </div>
            <button className="ghost wide" onClick={() => setPicking(null)}>
              رجوع
            </button>
          </section>
        </div>
      ) : null}

      {tab === "stock" ? (
        <section className="card panel">
          <h2>{counting ? "جرد المقاسات" : "المخزون الحالي"}</h2>
          <p className="muted">
            كل مقاس له سعره وكميته. الكميات تبدأ من صفر لحد ما تعدّي الزجاجات والزيوت. أسعار البيع من القائمة، وتقدري تعدّليها من الأدمن.
          </p>
          {!data?.settings.stockOpened ? (
            <label className="field">
              عهدة الكاش في الدرج
              <input value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} inputMode="numeric" />
            </label>
          ) : null}
          <table className="table">
            <thead>
              <tr>
                <th>الصنف</th>
                <th>السعر</th>
                <th>{counting ? "الكمية" : "المتبقي"}</th>
              </tr>
            </thead>
            <tbody>
              {catalog.map(({ product, variant }) => (
                <tr key={variant.id}>
                  <td>{itemName(product, variant)}</td>
                  <td>
                    {counting && data?.viewer.admin ? (
                      <input
                        value={prices[variant.id] ?? ""}
                        onChange={(event) => setPrices((current) => ({ ...current, [variant.id]: event.target.value }))}
                        inputMode="numeric"
                      />
                    ) : (
                      egp(variant.priceEgp)
                    )}
                  </td>
                  <td>
                    {counting ? (
                      <input
                        value={counts[variant.id] ?? "0"}
                        onChange={(event) => setCounts((current) => ({ ...current, [variant.id]: event.target.value }))}
                        inputMode="numeric"
                      />
                    ) : (
                      variant.stock
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {counting ? (
            <button className="primary wide" disabled={busy || cashier.trim().length < 2} onClick={saveOpening}>
              {data?.settings.stockOpened ? "حفظ جرد المقاسات وفتح البيع" : "حفظ الجرد وفتح البيع"}
            </button>
          ) : (
            <div>
              <h2>تسوية كمية</h2>
              <div className="field">
                <select value={adjustId} onChange={(event) => setAdjustId(event.target.value ? Number(event.target.value) : "")}>
                  <option value="">اختاري المقاس</option>
                  {catalog.map(({ product, variant }) => (
                    <option key={variant.id} value={variant.id}>
                      {itemName(product, variant)} · الحالي {variant.stock}
                    </option>
                  ))}
                </select>
              </div>
              <label className="field">
                الكمية الصحيحة
                <input value={adjustQty} onChange={(event) => setAdjustQty(event.target.value)} inputMode="numeric" />
              </label>
              <label className="field">
                سبب التسوية
                <input value={adjustNote} onChange={(event) => setAdjustNote(event.target.value)} placeholder="زجاجة اتكسرت، أو عدّ غلط" />
              </label>
              <button className="ghost wide" disabled={busy} onClick={saveAdjust}>
                تسجيل التسوية
              </button>
            </div>
          )}
        </section>
      ) : null}

      {tab === "money" && data ? (
        <section>
          <div className="stats">
            <div className="card stat">صافي المبيعات<b>{egp(data.money.netSalesEgp)}</b></div>
            <div className="card stat">كاش متوقع في الدرج<b>{egp(data.money.expectedCashEgp)}</b></div>
            <div className="card stat">إنستاباي<b>{egp(data.money.paid.instapay)}</b></div>
            <div className="card stat">كارت<b>{egp(data.money.paid.card)}</b></div>
          </div>
          <p className="muted">المرتجعات: {data.money.returned.count} فاتورة، وكاش راجع {egp(data.money.returned.cash)}.</p>
          <div className="card panel">
            <h2>آخر الفواتير</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>رقم</th>
                  <th>الكاشير</th>
                  <th>الدفع</th>
                  <th>المبلغ</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.recentSales.map((sale) => (
                  <tr key={sale.id}>
                    <td>{sale.id}</td>
                    <td>{sale.cashierLabel}</td>
                    <td>{payLabel[sale.paymentMethod]}</td>
                    <td>{egp(sale.totalEgp)}</td>
                    <td>
                      {sale.status === "paid" ? (
                        <button className="ghost" disabled={busy} onClick={() => refund(sale.id)}>
                          مرتجع
                        </button>
                      ) : (
                        <span className="muted">مترجعة</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {tab === "daily" ? <DailySales /> : null}

      {tab === "close" ? (
        <section className="card panel">
          <h2>إقفال اليوم</h2>
          <p className="muted">عدّي الكاش وكل مقاس، والنظام يقارن العدّ بالأرقام المسجلة.</p>
          <label className="field">
            الكاش اللي اتعدّ في الدرج
            <input value={countedCash} onChange={(event) => setCountedCash(event.target.value)} inputMode="numeric" />
          </label>
          <table className="table">
            <thead>
              <tr>
                <th>الصنف</th>
                <th>النظام</th>
                <th>العدّ الفعلي</th>
              </tr>
            </thead>
            <tbody>
              {catalog.map(({ product, variant }) => (
                <tr key={variant.id}>
                  <td>{itemName(product, variant)}</td>
                  <td>{variant.stock}</td>
                  <td>
                    <input
                      value={counts[variant.id] ?? ""}
                      onChange={(event) => setCounts((current) => ({ ...current, [variant.id]: event.target.value }))}
                      inputMode="numeric"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="primary wide" disabled={busy || cashier.trim().length < 2} onClick={closeDay}>
            حفظ الإقفال
          </button>
        </section>
      ) : null}

      {tab === "staff" && data?.viewer.role === "owner" ? (
        <section className="card panel">
          <h2>فريق الكاشير</h2>
          <p className="muted">ضيفي إيميل كل كاشير. الحساب اللي مش في القائمة مش هيقدر يبيع ولا يشوف الفلوس.</p>
          <label className="field">
            إيميل الكاشير
            <input value={staffEmail} onChange={(event) => setStaffEmail(event.target.value)} placeholder="name@example.com" />
          </label>
          <button className="primary wide" disabled={busy || staffEmail.trim().length < 5} onClick={addStaff}>
            إضافة كاشير
          </button>
          <table className="table">
            <thead>
              <tr>
                <th>الإيميل</th>
                <th>الدور</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {staff.map((member) => (
                <tr key={member.id}>
                  <td>{member.email || "صاحب الحساب"}</td>
                  <td>{member.role === "owner" ? "صاحب الحساب" : "كاشير"}</td>
                  <td>
                    {member.role === "cashier" ? (
                      <button className="ghost" disabled={busy} onClick={() => removeStaff(member.id)}>
                        مسح
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {tab === "admin" ? (
        <section className="card panel">
          <h2>الأدمن</h2>
          {!data?.viewer.admin ? (
            <div>
              <p className="muted">اكتبي سر صاحبة الحساب. بعدها تقدري تغيّري الأسعار وتضيفي أصناف.</p>
              <label className="field">
                سر الأدمن
                <input
                  value={adminSecret}
                  onChange={(event) => setAdminSecret(event.target.value)}
                  type="password"
                  autoComplete="off"
                />
              </label>
              <button className="primary wide" disabled={busy || adminSecret.trim().length < 1} onClick={loginAdmin}>
                دخول الأدمن
              </button>
            </div>
          ) : (
            <div>
              <p className="muted">تغيير السعر بيسري على البيع الجديد. الفواتير القديمة بتفضل بسعرها.</p>
              {data.viewer.via === "code" ? (
                <button className="ghost wide" disabled={busy} onClick={logoutAdmin}>
                  خروج الأدمن
                </button>
              ) : null}
              <table className="table">
                <thead>
                  <tr>
                    <th>الصنف</th>
                    <th>السعر</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.map(({ product, variant }) => (
                    <tr key={variant.id}>
                      <td>{itemName(product, variant)}</td>
                      <td>
                        <input
                          value={priceDrafts[variant.id] ?? String(variant.priceEgp)}
                          onChange={(event) =>
                            setPriceDrafts((current) => ({ ...current, [variant.id]: event.target.value }))
                          }
                          inputMode="numeric"
                        />
                      </td>
                      <td>
                        <button className="ghost" disabled={busy} onClick={() => savePrice(variant.id)}>
                          حفظ السعر
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h2>إضافة صنف</h2>
              <p className="muted">العطر الجديد بيتضاف بمقاسات 3 و10 و20 و30 و50 مل بنفس السعر، والكمية بتتحط على 50 مل.</p>
              <label className="field">
                الاسم العربي
                <input value={newNameAr} onChange={(event) => setNewNameAr(event.target.value)} />
              </label>
              <label className="field">
                الاسم الإنجليزي
                <input value={newNameEn} onChange={(event) => setNewNameEn(event.target.value)} />
              </label>
              <label className="field">
                السعر
                <input value={newPrice} onChange={(event) => setNewPrice(event.target.value)} inputMode="numeric" />
              </label>
              <label className="field">
                الكمية
                <input value={newStock} onChange={(event) => setNewStock(event.target.value)} inputMode="numeric" />
              </label>
              <label className="field">
                النوع
                <select value={newKind} onChange={(event) => setNewKind(event.target.value === "addon" ? "addon" : "perfume")}>
                  <option value="perfume">عطر</option>
                  <option value="addon">إضافة</option>
                </select>
              </label>
              <button className="primary wide" disabled={busy} onClick={createProduct}>
                إضافة الصنف
              </button>
            </div>
          )}
        </section>
      ) : null}
    </main>
  );
}
