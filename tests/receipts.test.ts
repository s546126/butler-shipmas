import { it, expect } from "vitest";
import {
  blank,
  checkOrder,
  decode,
  importDrafts,
} from "../../demo/src/radar/orders";
const example = () => ({
  ...blank(),
  item: "Market tote",
  amount: "42.50",
  points: [{ kind: "manual" as const, at: 1, value: 3195 }],
});
const file = (order: unknown, version = 2) =>
  JSON.stringify({ kind: "butler-return-radar", version, orders: [order] });
it("keeps price outcomes and distinct card credits in reviewed v2 backups only", () => {
  const order = {
    ...example(),
    matchStatus: "received" as const,
    matchCredit: "7.98",
    cardAmount: "4.00",
    cardStatus: "submitted" as const,
  };
  expect(checkOrder(order)).toBe("");
  expect(importDrafts(file({ ...order, unreviewed: "discard" }))).toEqual([
    order,
  ]);
  expect(() => importDrafts(file(order, 1))).toThrow();
  expect(() => importDrafts(JSON.stringify([order]))).toThrow();
  expect(() => decode(JSON.stringify([order, order]))).toThrow();
});
it("does not accept card numbers or unsupported evidence in receipt fields", () => {
  for (const key of ["store", "item", "quantityText", "url", "compareAt"])
    expect(checkOrder({ ...example(), [key]: "0000 0000 0000 0000" })).toBe(
      "private",
    );
  for (const invalid of [
    { points: [{ value: 10, at: 1, kind: "auto" }] },
    { matchStatus: "received", matchCredit: "22.00" },
    { cardStatus: "submitted" },
    { cardAmount: "-4" },
    { compareAt: 123 },
  ])
    expect(() => importDrafts(file({ ...example(), ...invalid }))).toThrow();
});
