export type PaymentMethod = "cash" | "instapay" | "card";

export const payLabel = { cash: "كاش", instapay: "إنستاباي", card: "كارت" } as const;

export function egp(value: number) {
  return `${value.toLocaleString("ar-EG")} ج.م`;
}
