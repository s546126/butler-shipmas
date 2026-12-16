// Find a member's store from a brand and a US zip code with OpenStreetMap
// Nominatim. Usage policy: at most one request per second across all users
// (the guard hands out slots), an identifying User-Agent, no bulk queries.
// Only the brand and zip code leave Butler; nothing about the member does.

export interface Place {
  brand: string;
  area?: string;
  address: string;
  lat: number;
  lon: number;
  km?: number;
}

export const BRANDS = ["Costco", "Trader Joe's", "Safeway", "Whole Foods", "Target", "Walmart", "H Mart", "99 Ranch"];

const UA = "ButlerShipmas/1.0 (+https://butler.vvtao.app)";
const BASE = "https://nominatim.openstreetmap.org/search";

type Wait = () => Promise<void>;

async function get(params: Record<string, string>, wait: Wait) {
  await wait();
  const url = BASE + "?" + new URLSearchParams({ format: "jsonv2", countrycodes: "us", ...params });
  const res = await fetch(url, {
    headers: { "user-agent": UA, referer: "https://butler.vvtao.app/", "accept-language": "en" },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw Error("osm " + res.status);
  return (await res.json()) as any[];
}

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const kx = 111.32 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lon - b.lon) * kx, (a.lat - b.lat) * 110.54);
};

function addressOf(r: any) {
  const a = r.address ?? {};
  const street = [a.house_number, a.road].filter(Boolean).join(" ");
  const city = a.city ?? a.town ?? a.village ?? a.suburb ?? a.hamlet;
  const tail = [a.state, a.postcode].filter(Boolean).join(" ");
  const parts = [street, city, tail].filter(Boolean);
  return { address: parts.length >= 2 ? parts.join(", ") : String(r.display_name ?? "").split(",").slice(0, 4).join(",").trim(), area: city as string | undefined };
}

// The three nearest stores of `brand` around `zip`, or [] if none.
export async function nearestStores(brand: string, zip: string, wait: Wait): Promise<Place[] | undefined> {
  const center = (await get({ postalcode: zip, limit: "1" }, wait))[0];
  if (!center) return;
  const c = { lat: Number(center.lat), lon: Number(center.lon) };
  const box = [c.lon - 0.3, c.lat + 0.25, c.lon + 0.3, c.lat - 0.25].map((n) => n.toFixed(4)).join(",");
  const hits = await get({ q: brand, viewbox: box, bounded: "1", limit: "40", addressdetails: "1" }, wait);
  const seen = new Set<string>();
  return hits
    // Shops only: skip the brand's fuel stations, pharmacies and offices.
    .filter((r) => r.category === "shop")
    .map((r) => {
      const p = { lat: Number(r.lat), lon: Number(r.lon) };
      const { address, area } = addressOf(r);
      return { brand, area, address, ...p, km: Math.round(km(c, p) * 10) / 10 };
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !seen.has(p.address) && seen.add(p.address))
    .sort((a, b) => a.km - b.km)
    .slice(0, 3);
}

// A store the member describes themselves: an address or "name city".
export async function searchPlaces(query: string, brand: string, wait: Wait): Promise<Place[]> {
  const q = query.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 120);
  if (!q) return [];
  const hits = await get({ q, limit: "10", addressdetails: "1" }, wait);
  const seen = new Set<string>();
  return hits
    .map((r) => {
      const { address, area } = addressOf(r);
      const named = typeof r.name === "string" && r.name ? r.name : brand || q;
      return { brand: brand || named, area, address, lat: Number(r.lat), lon: Number(r.lon), shop: r.category === "shop" };
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !seen.has(p.address) && seen.add(p.address))
    .sort((a, b) => Number(b.shop) - Number(a.shop))
    .slice(0, 3)
    .map(({ shop: _shop, ...p }) => p);
}
