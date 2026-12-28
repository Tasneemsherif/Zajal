"use client";

import { useEffect, useMemo, useState } from "react";
import { egp, payLabel, type PaymentMethod } from "./format";

type SaleItem = { name: string; size: string | null; qty: number; totalEgp: number };

type DailySale = {
  id: number;
  day: string;
  hour: number;
  createdAt: string;
  returnedAt: string | null;
  cashierLabel: string;
  paymentMethod: PaymentMethod;
  totalEgp: number;
  status: "paid" | "returned";
  items: SaleItem[];
};

type DaySummary = {
  day: string;
  sales: DailySale[];
  invoices: number;
  net: number;
  paid: Record<PaymentMethod, number>;
  returnedCount: number;
  returnedEgp: number;
  units: number;
  first: string;
  last: string;
};

const CAIRO = "Africa/Cairo";
const dayFormat = new Intl.DateTimeFormat("ar-EG", { timeZone: CAIRO, weekday: "long", day: "numeric", month: "long" });
const clockFormat = new Intl.DateTimeFormat("ar-EG", { timeZone: CAIRO, hour: "numeric", minute: "2-digit" });
const csvClock = new Intl.DateTimeFormat("en-GB", { timeZone: CAIRO, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function dayTitle(day: string) {
  return dayFormat.format(new Date(`${day}T12:00:00+02:00`));
}

function clock(iso: string) {
  return clockFormat.format(new Date(iso));
}

function hourLabel(hour: number) {
  const suffix = hour < 12 ? "ص" : "م";
  const shown = hour % 12 === 0 ? 12 : hour % 12;
  return `${shown.toLocaleString("ar-EG")} ${suffix}`;
}

function itemText(item: SaleItem) {
  const name = item.size ? `${item.name} ${item.size}` : item.name;
  return item.qty > 1 ? `${name} ×${item.qty.toLocaleString("ar-EG")}` : name;
}

function summarize(sales: DailySale[]): DaySummary[] {
  const byDay = new Map<string, DailySale[]>();
  for (const sale of sales) {
    const list = byDay.get(sale.day) ?? [];
    list.push(sale);
    byDay.set(sale.day, list);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, list]) => {
      const ordered = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const paidSales = ordered.filter((sale) => sale.status === "paid");
      const returned = ordered.filter((sale) => sale.status === "returned");
      const paid = { cash: 0, instapay: 0, card: 0 };
      for (const sale of paidSales) paid[sale.paymentMethod] += sale.totalEgp;
      return {
        day,
        sales: ordered,
        invoices: paidSales.length,
        net: paid.cash + paid.instapay + paid.card,
        paid,
        returnedCount: returned.length,
        returnedEgp: returned.reduce((sum, sale) => sum + sale.totalEgp, 0),
        units: paidSales.reduce((sum, sale) => sum + sale.items.reduce((count, item) => count + item.qty, 0), 0),
        first: ordered[0].createdAt,
        last: ordered[ordered.length - 1].createdAt,
      };
    });
}

function csvCell(value: string | number) {
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadDay(summary: DaySummary) {
  const header = ["رقم الفاتورة", "التاريخ", "الوقت", "الكاشير", "الدفع", "الأصناف", "المبلغ", "الحالة", "وقت المرتجع"];
  const rows = summary.sales.map((sale) => [
    sale.id,
    summary.day,
    csvClock.format(new Date(sale.createdAt)),
    sale.cashierLabel,
    payLabel[sale.paymentMethod],
    sale.items.map(itemText).join("، "),
    sale.totalEgp,
    sale.status === "paid" ? "مدفوعة" : "مترجعة",
    sale.returnedAt ? csvClock.format(new Date(sale.returnedAt)) : "",
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `zajal-sales-${summary.day}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function DailySales() {
  const [sales, setSales] = useState<DailySale[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState("");

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const response = await fetch("/api/reports/daily");
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "تقرير المبيعات متقراش.");
        if (!alive) return;
        setSales(data.sales);
        setError("");
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "تقرير المبيعات متقراش.");
      }
    }
    load();
    const timer = setInterval(load, 10000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const days = useMemo(() => summarize(sales ?? []), [sales]);
  const selected = days.find((day) => day.day === picked) ?? days[0];
  const maxNet = Math.max(1, ...days.map((day) => day.net));
  const totalNet = days.reduce((sum, day) => sum + day.net, 0);
  const totalInvoices = days.reduce((sum, day) => sum + day.invoices, 0);

  const hours = useMemo(() => {
    if (!selected) return [];
    const byHour = new Map<number, { net: number; count: number }>();
    for (const sale of selected.sales) {
      if (sale.status !== "paid") continue;
      const bucket = byHour.get(sale.hour) ?? { net: 0, count: 0 };
      bucket.net += sale.totalEgp;
      bucket.count += 1;
      byHour.set(sale.hour, bucket);
    }
    const known = [...byHour.keys()];
    if (!known.length) return [];
    const list = [];
    for (let hour = Math.min(...known); hour <= Math.max(...known); hour++) {
      list.push({ hour, ...(byHour.get(hour) ?? { net: 0, count: 0 }) });
    }
    return list;
  }, [selected]);
  const maxHour = Math.max(1, ...hours.map((hour) => hour.net));

  const topItems = useMemo(() => {
    if (!selected) return [];
    const byItem = new Map<string, { label: string; qty: number; totalEgp: number }>();
    for (const sale of selected.sales) {
      if (sale.status !== "paid") continue;
      for (const item of sale.items) {
        const label = item.size ? `${item.name} · ${item.size}` : item.name;
        const entry = byItem.get(label) ?? { label, qty: 0, totalEgp: 0 };
        entry.qty += item.qty;
        entry.totalEgp += item.totalEgp;
        byItem.set(label, entry);
      }
    }
    return [...byItem.values()].sort((a, b) => b.qty - a.qty || b.totalEgp - a.totalEgp).slice(0, 8);
  }, [selected]);

  if (error && !sales) return <div className="banner bad">{error}</div>;
  if (!sales) return <div className="banner">بيحمّل المبيعات...</div>;
  if (!selected) return <div className="banner">لسه مفيش مبيعات.</div>;

  return (
    <section className="daily">
      {error ? <div className="banner bad">{error}</div> : null}
      <div className="stats">
        <div className="card stat">صافي كل الأيام<b>{egp(totalNet)}</b></div>
        <div className="card stat">عدد الفواتير<b>{totalInvoices.toLocaleString("ar-EG")}</b></div>
        <div className="card stat">أيام البيع<b>{days.length.toLocaleString("ar-EG")}</b></div>
        <div className="card stat">متوسط اليوم<b>{egp(Math.round(totalNet / days.length))}</b></div>
      </div>

      <div className="card panel">
        <h2>المبيعات بالأيام</h2>
        <p className="muted">الأوقات بتوقيت القاهرة. الصافي من غير الفواتير المترجعة.</p>
        <div className="days">
          {days.map((day) => (
            <button
              key={day.day}
              className={`day-row ${day.day === selected.day ? "active" : ""}`}
              onClick={() => setPicked(day.day)}
            >
              <span className="day-name">{dayTitle(day.day)}</span>
              <span className="bar">
                <span style={{ width: `${(day.net / maxNet) * 100}%` }} />
              </span>
              <strong>{egp(day.net)}</strong>
              <span className="muted">
                {day.invoices.toLocaleString("ar-EG")} فاتورة · {clock(day.first)} – {clock(day.last)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="day-head">
        <h2>{dayTitle(selected.day)}</h2>
        <button className="ghost" onClick={() => downloadDay(selected)}>
          تحميل اليوم Excel
        </button>
      </div>
      <div className="stats">
        <div className="card stat">صافي اليوم<b>{egp(selected.net)}</b></div>
        <div className="card stat">الفواتير<b>{selected.invoices.toLocaleString("ar-EG")}</b></div>
        <div className="card stat">
          متوسط الفاتورة<b>{egp(selected.invoices ? Math.round(selected.net / selected.invoices) : 0)}</b>
        </div>
        <div className="card stat">قطع اتباعت<b>{selected.units.toLocaleString("ar-EG")}</b></div>
      </div>
      <p className="muted">
        كاش {egp(selected.paid.cash)} · إنستاباي {egp(selected.paid.instapay)} · كارت {egp(selected.paid.card)}
        {selected.returnedCount
          ? ` · مرتجع ${selected.returnedCount.toLocaleString("ar-EG")} فاتورة بـ ${egp(selected.returnedEgp)}`
          : ""}
      </p>

      <div className="split">
        <div className="card panel">
          <h2>البيع بالساعة</h2>
          {hours.length ? (
            <div className="hours">
              {hours.map((hour) => (
                <div className="hour" key={hour.hour}>
                  <span>{hourLabel(hour.hour)}</span>
                  <span className="bar">
                    <span style={{ width: `${(hour.net / maxHour) * 100}%` }} />
                  </span>
                  <span className="muted">
                    {hour.count ? `${egp(hour.net)} · ${hour.count.toLocaleString("ar-EG")} فاتورة` : "—"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">كل فواتير اليوم ده مترجعة.</p>
          )}
        </div>
        <div className="card panel">
          <h2>الأكثر مبيعاً</h2>
          {topItems.length ? (
            <table className="table">
              <tbody>
                {topItems.map((item) => (
                  <tr key={item.label}>
                    <td>{item.label}</td>
                    <td>{item.qty.toLocaleString("ar-EG")}</td>
                    <td>{egp(item.totalEgp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">مفيش أصناف مباعة.</p>
          )}
        </div>
      </div>

      <div className="card panel">
        <h2>فواتير اليوم بالوقت</h2>
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>الوقت</th>
                <th>رقم</th>
                <th>الكاشير</th>
                <th>الدفع</th>
                <th>الأصناف</th>
                <th>المبلغ</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {selected.sales.map((sale) => (
                <tr key={sale.id} className={sale.status === "returned" ? "returned" : ""}>
                  <td className="time">{clock(sale.createdAt)}</td>
                  <td>{sale.id}</td>
                  <td>{sale.cashierLabel}</td>
                  <td>{payLabel[sale.paymentMethod]}</td>
                  <td className="items">{sale.items.map(itemText).join("، ")}</td>
                  <td>{egp(sale.totalEgp)}</td>
                  <td>
                    {sale.status === "paid"
                      ? "مدفوعة"
                      : `مترجعة${sale.returnedAt ? ` ${clock(sale.returnedAt)}` : ""}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
