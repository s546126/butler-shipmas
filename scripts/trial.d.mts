import type { Lang } from "../src/locale";
export function trialCopy(lang: Lang): {
  names: string[];
  singlePurchases: string[][];
  reset: string;
  run: string;
  hint: string;
  bought: string;
  bought_crossed: string;
  used: string;
  used_out_tail: string;
  list_head: string;
  list_empty: string;
  inv_head: string;
  inv_empty: string;
  restock_soon: string;
  examples: Record<string, string>;
};
export function kitchen(
  t: ReturnType<typeof trialCopy>,
  state: { eggs: number; tomatoes: number; used: number },
  list: Set<string>,
): {
  reply(input: string): string;
  stock(): string;
  groceries(): string;
  canUse(): boolean;
};
