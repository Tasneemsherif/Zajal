"use client";

import { useEffect, useMemo, useState } from "react";

type Product = {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  priceEgp: number;
  stock: number;
  kind: "perfume" | "addon";
};

type Snapshot = {
  products: Product[];
  settings: { openingCashEgp: number; stockOpened: boolean; pricesConfirmed: boolean };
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

type Tab = "sell" | "stock" | "money" | "close" | "staff" | "admin";

const payLabel = { cash: "كاش", instapay: "إنستاباي", card: "كارت" } as const;

function egp(value: number) {
  return `${value.toLocaleString("ar-EG")} ج.م`;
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
    setCounts((current) => {
      const nextCounts = { ...current };
      for (const product of next.products) {
        if (nextCounts[product.id] === undefined) nextCounts[product.id] = String(product.stock);
      }
      return nextCounts;
    });
    setPrices((current) => {
      const nextPrices = { ...current };
      for (const product of next.products) {
        if (nextPrices[product.id] === undefined) nextPrices[product.id] = String(product.priceEgp);
      }
      return nextPrices;
    });
    setPriceDrafts((current) => {
      const nextDrafts = { ...current };
      for (const product of next.products) {
        if (nextDrafts[product.id] === undefined) nextDrafts[product.id] = String(product.priceEgp);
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
  const visible = products.filter((product) => {
    const q = query.trim();
    if (!q) return true;
    return product.nameAr.includes(q) || product.nameEn.toLowerCase().includes(q.toLowerCase());
  });

  const lines = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, qty]) => {
          const product = products.find((item) => item.id === Number(id));
          return product ? { product, qty } : null;
        })
        .filter((line): line is { product: Product; qty: number } => Boolean(line)),
    [cart, products],
  );
  const total = lines.reduce((sum, line) => sum + line.product.priceEgp * line.qty, 0);

  function add(product: Product) {
    setError("");
    setCart((current) => {
      const nextQty = (current[product.id] ?? 0) + 1;
      if (nextQty > product.stock) return current;
      return { ...current, [product.id]: nextQty };
    });
  }

  function changeQty(productId: number, qty: number) {
    setCart((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[productId];
      else next[productId] = qty;
      return next;
    });
  }

  async function checkout() {
    if (!data?.settings.stockOpened) {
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
          lines: lines.map((line) => ({ productId: line.product.id, qty: line.qty })),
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
      await api("/api/stock/open", {
        method: "POST",
        body: JSON.stringify({
          cashierLabel: cashier,
          openingCashEgp: Number(openingCash),
          counts: products.map((product) => ({ productId: product.id, qty: Number(counts[product.id] ?? 0) })),
          prices: products.map((product) => ({ productId: product.id, priceEgp: Number(prices[product.id] ?? 0) })),
        }),
      });
      setNotice("الجرد اتسجل. كل الأجهزة هتشوف نفس الكميات.");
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
          productId: Number(adjustId),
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
          counts: products.map((product) => ({ productId: product.id, qty: Number(counts[product.id] ?? 0) })),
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

  async function savePrice(productId: number) {
    setBusy(true);
    setError("");
    try {
      await api("/api/products/price", {
        method: "POST",
        body: JSON.stringify({ productId, priceEgp: Number(priceDrafts[productId] ?? 0) }),
      });
      setNotice("السعر اتغير.");
      setPriceDrafts((current) => {
        const next = { ...current };
        delete next[productId];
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
      {!data?.settings.stockOpened ? (
        <div className="banner warn">قبل البيع: عدّي الزجاجات واكتبي عهدة الكاش من تبويب الجرد.</div>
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
                  disabled={!data?.settings.stockOpened || product.stock <= 0 || busy}
                  onClick={() => add(product)}
                >
                  <strong>{product.nameAr}</strong>
                  <span>{product.nameEn} · {egp(product.priceEgp)}</span>
                  <span className={`stock ${product.stock <= 2 ? "low" : ""}`}>
                    {product.stock <= 0 ? "خلص" : `متبقي ${product.stock}`}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <aside className="card cart">
            <h2>الفاتورة</h2>
            {lines.length === 0 ? <p className="muted">اختاري العطور من القائمة.</p> : null}
            {lines.map((line) => (
              <div className="line" key={line.product.id}>
                <div>
                  <div>{line.product.nameAr}</div>
                  <div className="muted">{egp(line.product.priceEgp)}</div>
                </div>
                <div className="qty">
                  <button onClick={() => changeQty(line.product.id, line.qty - 1)}>-</button>
                  <span>{line.qty}</span>
                  <button
                    onClick={() => changeQty(line.product.id, line.qty + 1)}
                    disabled={line.qty >= line.product.stock}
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

      {tab === "stock" ? (
        <section className="card panel">
          <h2>{data?.settings.stockOpened ? "المخزون الحالي" : "جرد بداية الإيفينت"}</h2>
          <p className="muted">
            الأسعار الحالية من موقع زجل. عدّليها لو سعر الإيفينت مختلف. الكميات تبدأ من صفر لحد ما تعدّي الزجاجات.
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
                <th>{data?.settings.stockOpened ? "المتبقي" : "الكمية"}</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>{product.nameAr}</td>
                  <td>
                    {data?.settings.stockOpened || !data?.viewer.admin ? (
                      egp(product.priceEgp)
                    ) : (
                      <input
                        value={prices[product.id] ?? ""}
                        onChange={(event) => setPrices((current) => ({ ...current, [product.id]: event.target.value }))}
                        inputMode="numeric"
                      />
                    )}
                  </td>
                  <td>
                    {data?.settings.stockOpened ? (
                      product.stock
                    ) : (
                      <input
                        value={counts[product.id] ?? "0"}
                        onChange={(event) => setCounts((current) => ({ ...current, [product.id]: event.target.value }))}
                        inputMode="numeric"
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.settings.stockOpened ? (
            <button className="primary wide" disabled={busy || cashier.trim().length < 2} onClick={saveOpening}>
              حفظ الجرد وفتح البيع
            </button>
          ) : (
            <div>
              <h2>تسوية كمية</h2>
              <div className="field">
                <select value={adjustId} onChange={(event) => setAdjustId(event.target.value ? Number(event.target.value) : "")}>
                  <option value="">اختاري الصنف</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.nameAr} · الحالي {product.stock}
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

      {tab === "close" ? (
        <section className="card panel">
          <h2>إقفال اليوم</h2>
          <p className="muted">عدّي الكاش والزجاجات، والنظام يقارن العدّ بالأرقام المسجلة.</p>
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
              {products.map((product) => (
                <tr key={product.id}>
                  <td>{product.nameAr}</td>
                  <td>{product.stock}</td>
                  <td>
                    <input
                      value={counts[product.id] ?? ""}
                      onChange={(event) => setCounts((current) => ({ ...current, [product.id]: event.target.value }))}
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
                  {products.map((product) => (
                    <tr key={product.id}>
                      <td>{product.nameAr}</td>
                      <td>
                        <input
                          value={priceDrafts[product.id] ?? String(product.priceEgp)}
                          onChange={(event) =>
                            setPriceDrafts((current) => ({ ...current, [product.id]: event.target.value }))
                          }
                          inputMode="numeric"
                        />
                      </td>
                      <td>
                        <button className="ghost" disabled={busy} onClick={() => savePrice(product.id)}>
                          حفظ السعر
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h2>إضافة صنف</h2>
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
