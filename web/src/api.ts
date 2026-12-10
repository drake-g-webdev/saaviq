import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"),
    headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    credentials: "same-origin",
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("saaviq:logout"));
    throw new ApiError(res.status, data?.error ?? res.statusText);
  }
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e: any) => e?.status !== 401 && e?.status !== 404 && n < 2, refetchOnWindowFocus: true } },
});

export function useGet<T = any>(path: string | null, opts: { refetchInterval?: number | false | ((data: T | undefined) => number | false) } = {}) {
  const ri = opts.refetchInterval;
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api<T>(path!),
    enabled: !!path,
    refetchInterval: typeof ri === "function" ? (q) => ri(q.state.data) : ri,
  });
}

/** Mutation that invalidates everything on success (small app; keeps all views fresh). */
export function useAct<V = any, R = any>(fn: (v: V) => Promise<R>, onSuccess?: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation<R, ApiError, V>({
    mutationFn: fn,
    onSuccess: (r) => { qc.invalidateQueries(); onSuccess?.(r); },
  });
}

// ---------- Shared types ----------
export interface Supplier {
  id: number; name: string; kind: string; contact_name: string | null; phone: string | null; email: string | null;
  website: string | null; account_no: string | null; order_days: number[]; lead_days: number | null; min_order: number | null;
  notes: string | null; active: boolean; item_count?: number; below_par?: number;
}
export interface CustomUnit { name: string; qty_in_base: number }
export interface Item {
  id: number; name: string; kind: "ingredient" | "packaging" | "supply"; category: string; base_unit: string;
  custom_units: CustomUnit[]; supplier_id: number | null; supplier_name: string | null; supplier_sku: string | null;
  order_unit: string | null; par_level: number | null; on_hand: number; storage: string | null; notes: string | null;
  active: boolean; price_per_base: number | null; prev_price_per_base: number | null; price_date: string | null;
  price_source: string | null; used_in: number;
  ship_cost: number | null; ship_unit: string | null; product_per_base: number | null; price_shipping: number | null;
  price_qty_base: number | null; shipping_estimated: boolean | null; usable_pct: number | null;
}
export interface RecipeSummary {
  id: number; name: string; kind: "menu" | "prep"; menu_section: string | null; description: string | null; tags: string[];
  menu_price: number | null; yield_qty: number; yield_unit: string; active: boolean; sort_order: number; used_in: number;
  piece_name: string | null; piece_qty: number | null; piece_unit: string | null;
  total_cost: number; food_cost: number; packaging_cost: number; cost_per_portion: number;
  food_cost_per_portion: number; packaging_cost_per_portion: number;
  cost_pct: number | null; margin: number | null; issue_count: number; line_count: number;
  recipe_cost_per_portion: number; headline_serving: string | null; headline_price: number | null;
  servings: { serving_id: number; name: string; total: number; price: number | null; cost_pct: number | null; margin: number | null; uncostable: boolean; issue_count: number }[];
}
