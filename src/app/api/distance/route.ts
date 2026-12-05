import { type NextRequest, NextResponse } from "next/server";

const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";

export type DistanceResult = {
  straight_km: number; // 直線距離（km）
  distance_text: string | null; // 移動距離（経路ベース）
  duration_text: string | null; // 移動時間
  mode: string;
  ok: boolean; // 経路の距離・時間が取れたか
};

// 2点間の直線距離（haversine, km）
function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const la1 = (aLat * Math.PI) / 180;
  const la2 = (bLat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const o = searchParams.get("o"); // "lat,lng"
  const d = searchParams.get("d"); // "lat,lng"
  const mode = searchParams.get("mode") ?? "driving"; // driving / walking / transit

  if (!o || !d) return NextResponse.json({ error: "missing params" }, { status: 400 });

  const [oLat, oLng] = o.split(",").map(Number);
  const [dLat, dLng] = d.split(",").map(Number);
  const straight = Number(haversineKm(oLat, oLng, dLat, dLng).toFixed(1));

  const base: DistanceResult = {
    straight_km: straight,
    distance_text: null,
    duration_text: null,
    mode,
    ok: false,
  };

  if (!GOOGLE_MAPS_KEY) return NextResponse.json(base);

  let url =
    `https://maps.googleapis.com/maps/api/distancematrix/json` +
    `?origins=${o}&destinations=${d}` +
    `&mode=${mode}&language=ja&key=${GOOGLE_MAPS_KEY}`;
  if (mode === "transit") url += `&departure_time=now`;

  try {
    const res = await fetch(url);
    const data = (await res.json()) as {
      status: string;
      rows?: {
        elements?: {
          status: string;
          distance?: { text: string; value: number };
          duration?: { text: string; value: number };
        }[];
      }[];
    };
    const el = data.rows?.[0]?.elements?.[0];
    if (data.status === "OK" && el && el.status === "OK") {
      return NextResponse.json({
        ...base,
        distance_text: el.distance?.text ?? null,
        duration_text: el.duration?.text ?? null,
        ok: true,
      } satisfies DistanceResult);
    }
    return NextResponse.json(base);
  } catch {
    return NextResponse.json(base);
  }
}
