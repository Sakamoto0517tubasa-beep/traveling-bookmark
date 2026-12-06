"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Plus,
  Map as MapIcon,
  NotebookPen,
  Wallet,
  Ticket,
  Luggage,
  Share2,
  Users,
  Calendar,
  Trash2,
  Check,
  ExternalLink,
  Navigation,
  Globe,
  Heart,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { hasSupabase } from "@/lib/supabase";
import {
  getTrip,
  updateTrip,
  listSpots,
  updateSpot,
  deleteSpot,
  listExpenses,
  addExpense,
  deleteExpense,
  listDays,
  upsertDay,
  listSchedule,
  addSchedule,
  updateSchedule,
  deleteSchedule,
  listLinks,
  addLink,
  deleteLink,
  listTripPacking,
  addTripPacking,
  toggleTripPacking,
  deleteTripPacking,
} from "@/lib/db";
import type { Trip, Spot, Expense, DayPlan, ScheduleItem, LinkItem, TripPackingItem } from "@/lib/types";
import type { DistanceResult } from "@/app/api/distance/route";
import type { PlaceResult } from "@/app/api/search-place/route";
import { CATEGORY_META } from "@/lib/types";
import { toYen, formatYen, formatLocal } from "@/lib/currency";
import { countryCodeFromAddress, flagUrl } from "@/lib/countries";
import { countryInfo } from "@/lib/countryInfo";
import TripMap from "@/components/TripMap";
import AddSpotModal from "@/components/AddSpotModal";
import WeatherForecast from "@/components/WeatherForecast";
import CountdownTimer from "@/components/CountdownTimer";

type Tab = "map" | "plan" | "money" | "links" | "packing" | "info";

// メンバーのハート色（登録順: 1人目=青, 2人目=赤, …）
const MEMBER_COLORS = ["#2563eb", "#e11d48", "#16a34a", "#d97706"];

// メンバー別の行きたい度の合計
function sumLikes(by: Record<string, number> | undefined): number {
  if (!by) return 0;
  return Object.values(by).reduce((a, b) => a + (b || 0), 0);
}

// スポットを順番に回る Google マップの経路URL（現在地は含めず、登録順）
function buildRouteUrl(spots: Spot[]): string | null {
  const pts = spots.filter((s) => s.lat != null && s.lng != null).slice(0, 10);
  if (pts.length === 0) return null;
  if (pts.length === 1) {
    return `https://www.google.com/maps/dir/?api=1&destination=${pts[0].lat},${pts[0].lng}`;
  }
  const origin = `${pts[0].lat},${pts[0].lng}`;
  const destination = `${pts[pts.length - 1].lat},${pts[pts.length - 1].lng}`;
  const waypoints = pts
    .slice(1, -1)
    .map((s) => `${s.lat},${s.lng}`)
    .join("|");
  let url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}`;
  if (waypoints) url += `&waypoints=${encodeURIComponent(waypoints)}`;
  return url;
}

export default function TripPage() {
  return (
    <Suspense fallback={<p className="py-20 text-center text-sm text-gray-400">読み込み中…</p>}>
      <TripView />
    </Suspense>
  );
}

function TripView() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();

  const [trip, setTrip] = useState<Trip | null>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [tab, setTab] = useState<Tab>("map");
  const [showAdd, setShowAdd] = useState(false);
  const [loading, setLoading] = useState(true);

  // 行きたい度（メンバー別ハート）：連打に耐えるよう ref で集計し、DB保存はデバウンス
  const likeRef = useRef<Record<string, Record<string, number>>>({});
  const likeTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  function likeSpot(id: string, member: string) {
    const cur = likeRef.current[id] ?? {};
    const nextMap = { ...cur, [member]: (cur[member] ?? 0) + 1 };
    likeRef.current[id] = nextMap;
    setSpots((prev) => prev.map((x) => (x.id === id ? { ...x, likes_by: nextMap } : x)));
    clearTimeout(likeTimers.current[id]);
    likeTimers.current[id] = setTimeout(() => {
      updateSpot(id, { likes_by: nextMap }).catch(() => {});
    }, 500);
  }

  const load = useCallback(async () => {
    if (!hasSupabase || !id) {
      setLoading(false);
      return;
    }
    const [t, s, e] = await Promise.all([getTrip(id), listSpots(id), listExpenses(id)]);
    setTrip(t);
    setSpots(s);
    likeRef.current = Object.fromEntries(s.map((sp) => [sp.id, { ...(sp.likes_by ?? {}) }]));
    setExpenses(e);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const totalYen = useMemo(() => {
    if (!trip) return 0;
    const local = spots.reduce((sum, s) => sum + (s.admission_fee || 0) + (s.hotel_fee || 0), 0);
    return toYen(local, trip.currency_rate);
  }, [spots, trip]);

  async function share() {
    const url = `${window.location.origin}/trip/${id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: trip?.name ?? "旅行", url });
      } else {
        await navigator.clipboard.writeText(url);
        alert("共有リンクをコピーしました：\n" + url);
      }
    } catch {
      /* cancelled */
    }
  }

  if (loading) {
    return <p className="py-20 text-center text-sm text-gray-400">読み込み中…</p>;
  }

  if (!hasSupabase) {
    return (
      <main className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-gray-500">
          Supabase の設定後に旅行を表示できます。<code>.env.local</code> を設定してください。
        </p>
      </main>
    );
  }

  if (!trip) {
    return (
      <main className="mx-auto max-w-2xl p-6 text-center">
        <p className="text-sm text-gray-500">旅行が見つかりませんでした。</p>
        <button onClick={() => router.push("/")} className="mt-3 text-sm font-bold text-brand">
          一覧に戻る
        </button>
      </main>
    );
  }

  const members = trip.members.length > 0 ? trip.members : ["つばにゃ", "りの"];

  return (
    <main className="mx-auto min-h-dvh max-w-2xl bg-background pb-24">
      {/* ヘッダー */}
      <header className="sticky top-0 z-20 border-b border-line bg-navy px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <button onClick={() => router.push("/")} className="rounded p-1 hover:bg-white/10">
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-bold">{trip.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/60">
              {(trip.start_date || trip.end_date) && (
                <span className="flex items-center gap-1">
                  <Calendar className="size-3" />
                  {(trip.start_date ?? "").replaceAll("-", "/").slice(5)}
                  {trip.end_date ? `〜${trip.end_date.replaceAll("-", "/").slice(5)}` : ""}
                </span>
              )}
              {trip.members.length > 0 && (
                <span className="flex items-center gap-1">
                  <Users className="size-3" />
                  {trip.members.join("・")}
                </span>
              )}
            </div>
          </div>
          <button onClick={share} className="rounded p-2 hover:bg-white/10" title="共有">
            <Share2 className="size-5" />
          </button>
        </div>

        {/* 合計金額バー */}
        <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-white/10 px-3 py-2">
          <span className="text-xs text-white/70">旅行の合計（入場料＋ホテル）</span>
          <span className="tnum text-base font-bold">{formatYen(totalYen)}</span>
        </div>
      </header>

      {/* 出発カウントダウン（秒まで） */}
      <CountdownTimer start={trip.start_date} end={trip.end_date} />

      {/* タブ内容 */}
      {tab === "map" && (
        <>
          <TripMap
            spots={spots}
            height={320}
            onMarkerClick={(s) => router.push(`/trip/${id}/spot/${s.id}`)}
            tripId={id}
            onAddSpot={load}
          />
          {buildRouteUrl(spots) && (
            <div className="border-b border-line bg-white px-4 py-2.5">
              <a
                href={buildRouteUrl(spots)!}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-md bg-navy py-2.5 text-sm font-bold text-white hover:opacity-90"
              >
                <Navigation className="size-4" />
                スポットを順に回るルートを見る
              </a>
              <p className="mt-1.5 text-center text-[11px] text-gray-400">
                Googleマップで登録順の経路を開きます（道案内・所要時間もそこで確認）
              </p>
            </div>
          )}
          <DistanceTool spots={spots} />
          <section className="p-4">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-500">スポット（{spots.length}）</h2>
              <button
                onClick={() => setShowAdd(true)}
                className="flex items-center gap-1 rounded-md bg-brand px-3 py-2 text-sm font-bold text-white hover:bg-brand-dark"
              >
                <Plus className="size-4" />
                追加
              </button>
            </div>
            {spots.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400">
                <span>ハートを連打するほど上に！</span>
                {members.map((m, i) => (
                  <span key={m} className="flex items-center gap-1">
                    <Heart
                      className="size-3.5"
                      style={{ color: MEMBER_COLORS[i % MEMBER_COLORS.length], fill: MEMBER_COLORS[i % MEMBER_COLORS.length] }}
                    />
                    <span className="font-bold text-gray-500">{m}</span>
                  </span>
                ))}
              </div>
            )}
            {spots.length === 0 ? (
              <div className="rounded-md border border-dashed border-line bg-white py-14 text-center">
                <p className="text-sm font-bold text-gray-600">まだスポットがありません</p>
                <p className="mt-1 text-xs text-gray-400">「追加」から場所を検索して登録しましょう</p>
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-2">
                {[...spots]
                  .sort(
                    (a, b) =>
                      sumLikes(b.likes_by) - sumLikes(a.likes_by) ||
                      a.order_index - b.order_index,
                  )
                  .map((s, i) => (
                    <SpotCard
                      key={s.id}
                      spot={s}
                      trip={trip}
                      rank={i + 1}
                      members={members}
                      onLike={(m) => likeSpot(s.id, m)}
                      onClick={() => router.push(`/trip/${id}/spot/${s.id}`)}
                      onDelete={async () => {
                        if (!confirm(`「${s.name}」を削除しますか？`)) return;
                        await deleteSpot(s.id);
                        await load();
                      }}
                    />
                  ))}
              </ul>
            )}
          </section>
        </>
      )}

      {tab === "plan" && <PlanTab trip={trip} spots={spots} />}
      {tab === "money" && (
        <MoneyTab
          trip={trip}
          spots={spots}
          expenses={expenses}
          onAdd={async (inp) => {
            await addExpense(inp);
            await load();
          }}
          onDelete={async (eid) => {
            await deleteExpense(eid);
            await load();
          }}
          onSetBudget={async (yen) => {
            await updateTrip(trip.id, { budget: yen });
            await load();
          }}
        />
      )}
      {tab === "links" && <LinksTab trip={trip} />}
      {tab === "packing" && <PackingTab trip={trip} />}
      {tab === "info" && <CountryInfoTab spots={spots} />}

      {/* 下タブ */}
      <nav className="fixed inset-x-0 bottom-0 z-20 mx-auto flex max-w-2xl border-t border-line bg-white">
        {([
          { key: "map", label: "マップ", icon: MapIcon },
          { key: "plan", label: "しおり", icon: NotebookPen },
          { key: "money", label: "おかね", icon: Wallet },
          { key: "links", label: "予約", icon: Ticket },
          { key: "packing", label: "持ち物", icon: Luggage },
          { key: "info", label: "現地", icon: Globe },
        ] as const).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-bold ${
              tab === t.key ? "text-brand" : "text-gray-400"
            }`}
          >
            <t.icon className="size-5" />
            {t.label}
          </button>
        ))}
      </nav>

      {showAdd && <AddSpotModal tripId={id} onClose={() => setShowAdd(false)} onAdded={load} />}
    </main>
  );
}

// ---- 移動時間を調べる ----
const DIST_MODES: { key: string; label: string }[] = [
  { key: "driving", label: "🚗 車" },
  { key: "transit", label: "🚆 電車・バス" },
  { key: "walking", label: "🚶 徒歩" },
];

// 出発地/目的地の指定（現在地 or 具体的な場所）
type LocTarget =
  | { kind: "current" }
  | { kind: "place"; lat: number; lng: number; name: string }
  | null;

// 場所ピッカー：登録スポット・現在地・Google検索から選べる
function LocationPicker({
  value,
  onChange,
  spots,
  placeholder,
}: {
  value: LocTarget;
  onChange: (t: LocTarget) => void;
  spots: Spot[];
  placeholder: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [searching, setSearching] = useState(false);

  // 選択内容を入力欄に反映
  useEffect(() => {
    if (value?.kind === "current") setQ("現在地");
    else if (value?.kind === "place") setQ(value.name);
  }, [value]);

  // 入力に応じてGoogle検索（デバウンス）
  useEffect(() => {
    const term = q.trim();
    if (!open || term.length < 2 || term === "現在地") {
      setResults([]);
      return;
    }
    let active = true;
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/search-place?q=${encodeURIComponent(term)}`)
        .then((r) => r.json())
        .then((d: PlaceResult[]) => {
          if (active) setResults(d);
        })
        .catch(() => {
          if (active) setResults([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [q, open]);

  const term = q.trim();
  const filteredSpots = spots.filter(
    (s) => s.lat != null && s.lng != null && (term === "現在地" || !term || s.name.includes(term)),
  );

  function pick(t: LocTarget) {
    onChange(t);
    setOpen(false);
  }

  const itemCls = "block w-full px-3 py-2 text-left text-sm hover:bg-gray-50";

  return (
    <div className="relative">
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className="w-full rounded-md border border-line bg-gray-50 px-3 py-2 text-sm outline-none focus:border-brand"
      />
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-md border border-line bg-white shadow-lg">
            <button onClick={() => pick({ kind: "current" })} className={`${itemCls} font-bold text-brand`}>
              📍 現在地
            </button>
            {filteredSpots.length > 0 && (
              <p className="border-t border-line bg-gray-50 px-3 py-1 text-[10px] font-bold text-gray-400">
                登録スポット
              </p>
            )}
            {filteredSpots.map((s) => (
              <button
                key={s.id}
                onClick={() => pick({ kind: "place", lat: s.lat!, lng: s.lng!, name: s.name })}
                className={itemCls}
              >
                {s.name}
              </button>
            ))}
            {term.length >= 2 && term !== "現在地" && (
              <>
                <p className="border-t border-line bg-gray-50 px-3 py-1 text-[10px] font-bold text-gray-400">
                  検索結果
                </p>
                {searching ? (
                  <p className="px-3 py-2 text-xs text-gray-400">検索中…</p>
                ) : results.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-gray-400">見つかりませんでした</p>
                ) : (
                  results.map((r) => (
                    <button
                      key={r.place_id}
                      onClick={() => pick({ kind: "place", lat: r.lat, lng: r.lng, name: r.name })}
                      className={itemCls}
                    >
                      <span className="font-bold text-gray-800">{r.name}</span>
                      {r.address && <span className="block truncate text-[11px] text-gray-400">{r.address}</span>}
                    </button>
                  ))
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function DistanceTool({ spots }: { spots: Spot[] }) {
  const pts = spots.filter((s) => s.lat != null && s.lng != null);
  const [open, setOpen] = useState(false);
  const [fromT, setFromT] = useState<LocTarget>({ kind: "current" });
  const [toT, setToT] = useState<LocTarget>(null);
  const [mode, setMode] = useState("driving");
  const [result, setResult] = useState<DistanceResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<"idle" | "loading" | "error">("idle");

  const needCurrent = fromT?.kind === "current" || toT?.kind === "current";

  // 現在地の取得（必要なときだけ）
  useEffect(() => {
    if (!needCurrent || currentPos || geoStatus === "loading") return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoStatus("error");
      return;
    }
    setGeoStatus("loading");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setCurrentPos({ lat: p.coords.latitude, lng: p.coords.longitude });
        setGeoStatus("idle");
      },
      () => setGeoStatus("error"),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, [needCurrent, currentPos, geoStatus]);

  function coordOf(t: LocTarget): { lat: number; lng: number; name: string } | null {
    if (!t) return null;
    if (t.kind === "current") return currentPos ? { ...currentPos, name: "現在地" } : null;
    return { lat: t.lat, lng: t.lng, name: t.name };
  }

  const o = coordOf(fromT);
  const d = coordOf(toT);
  const sameSel = !!o && !!d && o.lat === d.lat && o.lng === d.lng;

  useEffect(() => {
    if (!o || !d || sameSel) {
      setResult(null);
      return;
    }
    let active = true;
    setLoading(true);
    const url = `/api/distance?o=${o.lat},${o.lng}&d=${d.lat},${d.lng}&mode=${mode}`;
    fetch(url)
      .then((r) => r.json())
      .then((j: DistanceResult) => {
        if (active) setResult(j);
      })
      .catch(() => {
        if (active) setResult(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o?.lat, o?.lng, d?.lat, d?.lng, mode]);

  const dirUrl =
    o && d
      ? `https://www.google.com/maps/dir/?api=1&origin=${o.lat},${o.lng}&destination=${d.lat},${d.lng}&travelmode=${mode}`
      : null;

  return (
    <div className="border-b border-line bg-white px-4 py-3">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-sm font-bold text-gray-700"
      >
        <span className="flex items-center gap-1.5">
          <Navigation className="size-4 text-brand" />
          移動時間を調べる
        </span>
        {open ? <ChevronUp className="size-4 text-gray-400" /> : <ChevronDown className="size-4 text-gray-400" />}
      </button>

      {open && (
        <div className="mt-3 space-y-2.5">
          <LocationPicker value={fromT} onChange={setFromT} spots={pts} placeholder="出発地（検索もできます）" />
          <div className="text-center text-xs text-gray-300">↓</div>
          <LocationPicker value={toT} onChange={setToT} spots={pts} placeholder="目的地（検索もできます）" />

          <div className="flex gap-2 pt-1">
            {DIST_MODES.map((m) => (
              <button
                key={m.key}
                onClick={() => setMode(m.key)}
                className={`flex-1 rounded-md px-2 py-1.5 text-xs font-bold ${
                  mode === m.key ? "bg-brand text-white" : "border border-line bg-white text-gray-500"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {needCurrent && geoStatus === "error" && !currentPos ? (
            <p className="py-2 text-center text-xs text-rose-500">
              現在地を取得できませんでした。位置情報の利用を許可してください。
            </p>
          ) : needCurrent && !currentPos ? (
            <p className="py-2 text-center text-xs text-gray-400">現在地を取得中…</p>
          ) : !o || !d ? (
            <p className="py-2 text-center text-xs text-gray-400">出発地と目的地を選んでください</p>
          ) : sameSel ? (
            <p className="py-2 text-center text-xs text-gray-400">別々の場所を選んでください</p>
          ) : loading ? (
            <p className="py-2 text-center text-xs text-gray-400">計算中…</p>
          ) : result ? (
            <div className="overflow-hidden rounded-md border border-line">
              {result.ok ? (
                <div className="border-l-4 border-brand bg-gray-50 px-4 py-3">
                  <p className="text-[11px] font-bold tracking-wide text-gray-500">
                    所要時間（{o.name} → {d.name}）
                  </p>
                  <p className="tnum text-[28px] font-extrabold leading-none text-navy">
                    {result.duration_text}
                  </p>
                </div>
              ) : (
                <div className="border-l-4 border-gray-300 bg-gray-50 px-4 py-3">
                  <p className="text-sm font-bold text-gray-600">ルートが見つかりませんでした</p>
                  <p className="mt-1 text-[11px] text-gray-400">
                    別の移動手段を選ぶか、下のボタンで確認してください
                  </p>
                </div>
              )}
              {dirUrl && (
                <a
                  href={dirUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 border-t border-line bg-white py-2.5 text-xs font-bold text-brand hover:bg-rose-50"
                >
                  <ExternalLink className="size-3.5" />
                  Googleマップで経路を見る
                </a>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ---- スポットカード ----
function SpotCard({
  spot,
  trip,
  rank,
  members,
  onClick,
  onDelete,
  onLike,
}: {
  spot: Spot;
  trip: Trip;
  rank: number;
  members: string[];
  onClick: () => void;
  onDelete: () => void;
  onLike: (member: string) => void;
}) {
  const meta = CATEGORY_META[spot.category];
  const cost = (spot.admission_fee || 0) + (spot.hotel_fee || 0);
  const likesBy = spot.likes_by ?? {};
  const total = sumLikes(likesBy);
  const medal = total > 0 ? (rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : null) : null;
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") onClick();
        }}
        className="flex w-full cursor-pointer items-center gap-3 rounded-md border border-line bg-white p-2.5 text-left hover:bg-gray-50"
      >
        <div className="relative size-16 shrink-0">
          {spot.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={spot.photo} alt="" loading="lazy" decoding="async" className="size-16 rounded object-cover" />
          ) : (
            <div
              className="flex size-16 items-center justify-center rounded text-white"
              style={{ backgroundColor: meta.color }}
            >
              <MapIcon className="size-5" />
            </div>
          )}
          {/* 順位バッジ */}
          <span
            className={`absolute -left-2 -top-2 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-white px-1 text-[11px] font-bold shadow ${
              medal ? "bg-white" : "bg-navy text-white"
            }`}
          >
            {medal ?? rank}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
              style={{ backgroundColor: meta.color }}
            >
              {meta.label}
            </span>
            {spot.day != null && (
              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-bold text-gray-500">
                Day {spot.day}
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-sm font-bold text-gray-900">{spot.name}</p>
          {spot.address && <p className="truncate text-[11px] text-gray-400">{spot.address}</p>}
          {cost > 0 && (
            <p className="tnum mt-0.5 text-[11px] text-gray-400">
              {formatLocal(cost, trip.currency_code)}（{formatYen(toYen(cost, trip.currency_rate))}）
            </p>
          )}
        </div>
        {/* 行きたい度（メンバー別ハート・連打OK） */}
        <div className="flex shrink-0 flex-col gap-1">
          {members.map((m, i) => {
            const color = MEMBER_COLORS[i % MEMBER_COLORS.length];
            const c = likesBy[m] ?? 0;
            return (
              <button
                key={m}
                onClick={(e) => {
                  e.stopPropagation();
                  onLike(m);
                }}
                className="flex items-center gap-1 rounded-full px-1.5 py-0.5 transition-transform hover:bg-gray-100 active:scale-90"
                title={`${m}の「行きたい！」`}
                aria-label={`${m}の行きたい`}
              >
                <Heart
                  className="size-5"
                  style={c > 0 ? { color, fill: color } : { color: "#d1d5db" }}
                />
                <span
                  className="tnum w-3 text-[11px] font-bold"
                  style={{ color: c > 0 ? color : "#9ca3af" }}
                >
                  {c}
                </span>
              </button>
            );
          })}
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="shrink-0 self-start rounded-full p-2 text-gray-300 hover:bg-red-50 hover:text-brand"
          title="このスポットを削除"
          aria-label="このスポットを削除"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
    </li>
  );
}

// ---- しおり（日程表・タイムライン）----
const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];

function PlanTab({ trip, spots }: { trip: Trip; spots: Spot[] }) {
  const [dayPlans, setDayPlans] = useState<DayPlan[]>([]);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const [d, s] = await Promise.all([listDays(trip.id), listSchedule(trip.id)]);
    setDayPlans(d);
    setItems(s);
    setLoading(false);
  }, [trip.id]);

  useEffect(() => {
    reload();
  }, [reload]);

  const days = useMemo(() => {
    let n = 3;
    if (trip.start_date && trip.end_date) {
      const s = new Date(trip.start_date);
      const e = new Date(trip.end_date);
      n = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86400000) + 1);
    }
    const maxItemDay = items.reduce((m, it) => Math.max(m, it.day), 0);
    const maxSpotDay = spots.reduce((m, sp) => Math.max(m, sp.day ?? 0), 0);
    n = Math.max(n, maxItemDay, maxSpotDay, 1);
    return Array.from({ length: Math.min(n, 30) }, (_, i) => i + 1);
  }, [trip, items, spots]);

  function dateLabel(day: number): string | null {
    if (!trip.start_date) return null;
    const d = new Date(trip.start_date);
    d.setDate(d.getDate() + (day - 1));
    return `${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAY_JA[d.getDay()]}）`;
  }

  const titleFor = (day: number) => dayPlans.find((p) => p.day === day)?.title ?? "";

  async function saveTitle(day: number, title: string) {
    const saved = await upsertDay(trip.id, day, { title: title.trim() || null });
    setDayPlans((prev) => [...prev.filter((p) => p.day !== day), saved].sort((a, b) => a.day - b.day));
  }

  async function addItem(day: number, label: string, time: string | null) {
    const dayItems = items.filter((it) => it.day === day);
    const order = dayItems.length ? Math.max(...dayItems.map((it) => it.order_index)) + 1 : 0;
    const created = await addSchedule({ trip_id: trip.id, day, time, label, order_index: order });
    setItems((prev) => [...prev, created]);
  }

  async function patchItem(id: string, patch: { time?: string | null; label?: string }) {
    await updateSchedule(id, patch);
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  async function removeItem(id: string) {
    await deleteSchedule(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  // 予定の並べ替え（同じ日の中で上下に動かす）
  async function moveItem(day: number, id: string, dir: -1 | 1) {
    const list = items
      .filter((it) => it.day === day)
      .sort((a, b) => a.order_index - b.order_index || a.created_at.localeCompare(b.created_at));
    const idx = list.findIndex((it) => it.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const reordered = [...list];
    [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
    const updates = reordered
      .map((it, i) => ({ id: it.id, order: i }))
      .filter((u, i) => reordered[i].order_index !== u.order);
    setItems((prev) =>
      prev.map((it) => {
        const u = updates.find((x) => x.id === it.id);
        return u ? { ...it, order_index: u.order } : it;
      }),
    );
    await Promise.all(updates.map((u) => updateSchedule(u.id, { order_index: u.order })));
  }

  if (loading) return <p className="py-16 text-center text-sm text-gray-400">読み込み中…</p>;

  const firstSpot = spots.find((s) => s.lat != null && s.lng != null);

  return (
    <section className="space-y-5 p-4">
      <WeatherForecast lat={firstSpot?.lat ?? null} lng={firstSpot?.lng ?? null} />
      {days.map((d) => {
        const list = items.filter((it) => it.day === d).sort((a, b) => a.order_index - b.order_index);
        const dateStr = dateLabel(d);
        return (
          <div key={d} className="overflow-hidden rounded-md border border-line bg-white shadow-[0_1px_0_rgba(22,33,58,0.04)]">
            {/* 日付見出し */}
            <div className="flex items-stretch border-b border-line">
              <div className="flex w-14 shrink-0 flex-col items-center justify-center bg-navy py-2 leading-none text-white">
                <span className="text-xl font-bold">{d}</span>
                <span className="mt-0.5 text-[10px] font-bold text-white/70">日目</span>
              </div>
              <div className="min-w-0 flex-1 px-3 py-2">
                {dateStr && <span className="text-xs font-bold text-brand">{dateStr}</span>}
                <DayTitleInput key={`title-${d}`} initial={titleFor(d)} onSave={(v) => saveTitle(d, v)} />
              </div>
            </div>

            {/* タイムライン */}
            <div className="px-3 py-3">
              {list.length === 0 ? (
                <p className="py-2 text-center text-xs text-gray-400">まだ予定がありません。下から追加できます</p>
              ) : (
                <ul className="space-y-2">
                  {list.map((it, i) => (
                    <ScheduleRow
                      key={it.id}
                      item={it}
                      onPatch={patchItem}
                      onRemove={removeItem}
                      onMove={(dir) => moveItem(d, it.id, dir)}
                      isFirst={i === 0}
                      isLast={i === list.length - 1}
                    />
                  ))}
                </ul>
              )}
              <ScheduleAdder day={d} spots={spots} onAdd={addItem} />
            </div>
          </div>
        );
      })}
      <p className="px-1 text-[11px] leading-relaxed text-gray-400">
        時間はそのまま文字で書けます（例:「9:30〜13:00」「18:30頃」）。入力した内容は自動で保存されます。
      </p>
    </section>
  );
}

function DayTitleInput({ initial, onSave }: { initial: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <input
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== initial && onSave(v)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      placeholder="この日のテーマ（例: ルーヴル美術館・帰国）"
      className="mt-0.5 w-full border-none bg-transparent px-0 text-[15px] font-bold text-navy outline-none placeholder:text-[13px] placeholder:font-normal placeholder:text-gray-400"
    />
  );
}

function ScheduleRow({
  item,
  onPatch,
  onRemove,
  onMove,
  isFirst,
  isLast,
}: {
  item: ScheduleItem;
  onPatch: (id: string, patch: { time?: string | null; label?: string }) => void;
  onRemove: (id: string) => void;
  onMove: (dir: -1 | 1) => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const [time, setTime] = useState(item.time ?? "");
  const [label, setLabel] = useState(item.label);
  return (
    <li className="flex items-start gap-2">
      <div className="mt-0.5 flex shrink-0 flex-col">
        <button
          onClick={() => onMove(-1)}
          disabled={isFirst}
          className="text-gray-300 enabled:hover:text-brand disabled:opacity-25"
          title="上へ"
          aria-label="上へ移動"
        >
          <ChevronUp className="size-4" />
        </button>
        <button
          onClick={() => onMove(1)}
          disabled={isLast}
          className="-mt-1 text-gray-300 enabled:hover:text-brand disabled:opacity-25"
          title="下へ"
          aria-label="下へ移動"
        >
          <ChevronDown className="size-4" />
        </button>
      </div>
      <input
        value={time}
        onChange={(e) => setTime(e.target.value)}
        onBlur={() => time !== (item.time ?? "") && onPatch(item.id, { time: time.trim() || null })}
        placeholder="時間"
        className="tnum w-24 shrink-0 rounded-md border border-line bg-gray-50 px-2 py-1.5 text-xs outline-none focus:border-brand"
      />
      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => label !== item.label && onPatch(item.id, { label: label.trim() || item.label })}
        placeholder="予定・やること"
        className="min-w-0 flex-1 rounded-md border border-line bg-gray-50 px-2 py-1.5 text-sm outline-none focus:border-brand"
      />
      <button
        onClick={() => onRemove(item.id)}
        className="mt-1.5 shrink-0 text-gray-300 hover:text-rose-500"
        title="削除"
      >
        <Trash2 className="size-4" />
      </button>
    </li>
  );
}

function ScheduleAdder({
  day,
  spots,
  onAdd,
}: {
  day: number;
  spots: Spot[];
  onAdd: (day: number, label: string, time: string | null) => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        onClick={() => onAdd(day, "", null)}
        className="flex items-center gap-1 rounded border border-dashed border-gray-300 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 hover:border-brand hover:text-brand"
      >
        <Plus className="size-3.5" />
        予定を追加
      </button>
      {spots.length > 0 && (
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) {
              onAdd(day, e.target.value, null);
              e.target.value = "";
            }
          }}
          className="rounded border border-line bg-white px-2 py-1.5 text-xs text-gray-600 outline-none"
        >
          <option value="">スポットから追加</option>
          {spots.map((s) => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// ---- おかね（割り勘・精算）----
function MoneyTab({
  trip,
  spots,
  expenses,
  onAdd,
  onDelete,
  onSetBudget,
}: {
  trip: Trip;
  spots: Spot[];
  expenses: Expense[];
  onAdd: (inp: { trip_id: string; spot_id: string | null; payer: string; amount: number; label: string | null }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSetBudget: (yen: number | null) => Promise<void>;
}) {
  const members = trip.members.length > 0 ? trip.members : ["自分", "相手"];
  const [payer, setPayer] = useState(members[0]);
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");

  const paidBy = useMemo(() => {
    const m: Record<string, number> = {};
    members.forEach((x) => (m[x] = 0));
    expenses.forEach((e) => {
      m[e.payer] = (m[e.payer] ?? 0) + e.amount;
    });
    return m;
  }, [expenses, members]);

  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const perHead = members.length > 0 ? total / members.length : 0;

  // 2人の精算（誰が誰にいくら）
  const settlement = useMemo(() => {
    const balances = members.map((name) => ({ name, bal: (paidBy[name] ?? 0) - perHead }));
    const debtors = balances.filter((b) => b.bal < -0.5).sort((a, b) => a.bal - b.bal);
    const creditors = balances.filter((b) => b.bal > 0.5).sort((a, b) => b.bal - a.bal);
    const res: { from: string; to: string; amount: number }[] = [];
    let i = 0,
      j = 0;
    const d = debtors.map((x) => ({ ...x }));
    const c = creditors.map((x) => ({ ...x }));
    while (i < d.length && j < c.length) {
      const pay = Math.min(-d[i].bal, c[j].bal);
      res.push({ from: d[i].name, to: c[j].name, amount: pay });
      d[i].bal += pay;
      c[j].bal -= pay;
      if (Math.abs(d[i].bal) < 0.5) i++;
      if (Math.abs(c[j].bal) < 0.5) j++;
    }
    return res;
  }, [members, paidBy, perHead]);

  async function submit() {
    const a = Number(amount);
    if (!a || a <= 0) {
      alert("金額を入れてください");
      return;
    }
    await onAdd({
      trip_id: trip.id,
      spot_id: null,
      payer,
      amount: a,
      label: label.trim() || null,
    });
    setAmount("");
    setLabel("");
  }

  const field = "rounded-md border border-line bg-gray-50 px-3 py-2.5 text-sm outline-none focus:border-brand";

  // 予算（円）に対する見込み合計 = スポットの予定費用＋おかねの支出（すべて円換算）
  const plannedLocal = spots.reduce((s, sp) => s + (sp.admission_fee || 0) + (sp.hotel_fee || 0), 0);
  const usedYen = toYen(plannedLocal, trip.currency_rate) + toYen(total, trip.currency_rate);

  return (
    <section className="space-y-5 p-4">
      {/* 予算管理 */}
      <BudgetCard budget={trip.budget} usedYen={usedYen} onSetBudget={onSetBudget} />

      {/* サマリー */}
      <div className="rounded-md border border-line bg-white p-4">
        <p className="text-xs font-bold text-gray-500">みんなで使った合計</p>
        <p className="tnum mt-1 text-2xl font-bold text-navy">
          {formatLocal(total, trip.currency_code)}
          <span className="ml-2 text-sm font-normal text-gray-400">
            （{formatYen(toYen(total, trip.currency_rate))}）
          </span>
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {members.map((m) => (
            <div key={m} className="rounded-md bg-gray-50 p-2 text-center">
              <p className="truncate text-[11px] text-gray-500">{m} が立替</p>
              <p className="tnum text-sm font-bold text-gray-800">{formatLocal(paidBy[m] ?? 0, trip.currency_code)}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 精算結果 */}
      {settlement.length > 0 && (
        <div className="rounded-md border border-brand/30 bg-rose-50 p-4">
          <p className="mb-2 text-xs font-bold text-brand">精算</p>
          <ul className="space-y-1.5">
            {settlement.map((s, i) => (
              <li key={i} className="flex items-center justify-between text-sm">
                <span className="font-bold text-gray-800">
                  {s.from} → {s.to}
                </span>
                <span className="tnum font-bold text-brand">
                  {formatLocal(Math.round(s.amount), trip.currency_code)}
                  <span className="ml-1 text-[11px] font-normal text-gray-400">
                    ({formatYen(toYen(s.amount, trip.currency_rate))})
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 追加フォーム */}
      <div className="rounded-md border border-line bg-white p-4">
        <p className="mb-2 text-sm font-bold text-gray-700">支出を追加</p>
        <div className="grid grid-cols-2 gap-2">
          <select value={payer} onChange={(e) => setPayer(e.target.value)} className={field}>
            {members.map((m) => (
              <option key={m} value={m}>
                {m} が払った
              </option>
            ))}
          </select>
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={`金額（${trip.currency_code}）`}
            className={`${field} tnum`}
          />
        </div>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="項目（例: 夕食、入場料、タクシー）"
          className={`${field} mt-2 w-full`}
        />
        <button
          onClick={submit}
          className="mt-3 w-full rounded-md bg-navy py-2.5 text-sm font-bold text-white hover:opacity-90"
        >
          追加する
        </button>
      </div>

      {/* 明細 */}
      {expenses.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-bold text-gray-500">明細</p>
          <ul className="space-y-2">
            {expenses.map((e) => (
              <li key={e.id} className="flex items-center gap-3 rounded-md border border-line bg-white p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-gray-800">{e.label ?? "支出"}</p>
                  <p className="text-[11px] text-gray-400">{e.payer} が立替</p>
                </div>
                <span className="tnum text-sm font-bold text-gray-700">
                  {formatLocal(e.amount, trip.currency_code)}
                </span>
                <button onClick={() => onDelete(e.id)} className="text-[11px] text-gray-400 hover:text-rose-500">
                  削除
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="pt-1 text-center text-[11px] text-gray-400">
        {spots.length > 0 ? "" : "スポットを追加すると、入場料なども合計に反映できます"}
      </p>
    </section>
  );
}

// 予算カード（目標予算に対する見込み合計を可視化）
function BudgetCard({
  budget,
  usedYen,
  onSetBudget,
}: {
  budget: number | null;
  usedYen: number;
  onSetBudget: (yen: number | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(budget != null ? String(budget) : "");

  async function save() {
    const n = Number(input);
    await onSetBudget(n > 0 ? Math.round(n) : null);
    setEditing(false);
  }

  if (budget == null && !editing) {
    return (
      <div className="flex items-center justify-between rounded-md border border-dashed border-line bg-white px-4 py-3">
        <p className="text-sm font-bold text-gray-600">予算を決める 🎯</p>
        <button
          onClick={() => {
            setInput("");
            setEditing(true);
          }}
          className="rounded-md bg-navy px-3 py-1.5 text-xs font-bold text-white hover:opacity-90"
        >
          予算を設定
        </button>
      </div>
    );
  }

  if (editing) {
    return (
      <div className="rounded-md border border-line bg-white p-4">
        <p className="mb-2 text-sm font-bold text-gray-700">目標予算（円）</p>
        <div className="flex gap-2">
          <input
            type="number"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            placeholder="例: 300000"
            className="tnum w-full rounded-md border border-line bg-gray-50 px-3 py-2.5 text-sm outline-none focus:border-brand"
          />
          <button onClick={save} className="shrink-0 rounded-md bg-brand px-4 text-sm font-bold text-white hover:bg-brand-dark">
            保存
          </button>
        </div>
        {budget != null && (
          <button
            onClick={async () => {
              await onSetBudget(null);
              setEditing(false);
            }}
            className="mt-2 text-[11px] text-gray-400 hover:text-rose-500"
          >
            予算を削除する
          </button>
        )}
      </div>
    );
  }

  const b = budget ?? 0;
  const pct = b > 0 ? Math.min((usedYen / b) * 100, 100) : 0;
  const over = usedYen > b;
  const remaining = b - usedYen;
  const barColor = over ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <div className="rounded-md border border-line bg-white p-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-bold text-gray-500">予算</p>
        <button onClick={() => { setInput(String(b)); setEditing(true); }} className="text-[11px] font-bold text-brand hover:underline">
          変更
        </button>
      </div>
      <div className="flex items-end justify-between">
        <p className="tnum text-2xl font-bold text-navy">{formatYen(usedYen)}</p>
        <p className="tnum text-sm text-gray-400">/ {formatYen(b)}</p>
      </div>
      <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
      <p className={`mt-2 text-xs font-bold ${over ? "text-rose-500" : "text-gray-500"}`}>
        {over ? `予算オーバー ${formatYen(usedYen - b)}` : `残り ${formatYen(remaining)}`}
      </p>
      <p className="mt-1 text-[11px] text-gray-400">
        ※ スポットの予定費用（入場料・ホテル）＋おかねの支出の合計です
      </p>
    </div>
  );
}

// ---- 思い出 ----
// ---- リンク・予約 ----
function LinksTab({ trip }: { trip: Trip }) {
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");

  const reload = useCallback(async () => {
    setLinks(await listLinks(trip.id));
    setLoading(false);
  }, [trip.id]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function submit() {
    if (!label.trim()) {
      alert("タイトルを入れてください（例: 航空券、ホテル）");
      return;
    }
    let u = url.trim();
    if (u && !/^https?:\/\//i.test(u)) u = "https://" + u;
    const created = await addLink({
      trip_id: trip.id,
      label: label.trim(),
      url: u || null,
      memo: null,
      order_index: links.length,
    });
    setLinks((prev) => [...prev, created]);
    setLabel("");
    setUrl("");
  }

  async function remove(id: string) {
    await deleteLink(id);
    setLinks((prev) => prev.filter((l) => l.id !== id));
  }

  const field = "w-full rounded-md border border-line bg-gray-50 px-3 py-2.5 text-sm outline-none focus:border-brand";

  if (loading) return <p className="py-16 text-center text-sm text-gray-400">読み込み中…</p>;

  return (
    <section className="space-y-4 p-4">
      <div className="rounded-md border border-line bg-white p-4">
        <h2 className="mb-3 text-sm font-bold text-gray-700">予約を追加</h2>
        <div className="grid gap-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="タイトル（例: 航空券 ANA / ホテル予約）" className={field} />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder="URL（任意・予約確認ページなど）"
            className={field}
          />
          <button onClick={submit} className="rounded-md bg-navy py-2.5 text-sm font-bold text-white hover:opacity-90">
            追加する
          </button>
        </div>
      </div>

      {links.length === 0 ? (
        <div className="rounded-md border border-dashed border-line bg-white py-14 text-center">
          <Ticket className="mx-auto size-8 text-gray-300" />
          <p className="mt-3 text-sm font-bold text-gray-600">まだ予約がありません</p>
          <p className="mt-1 text-xs text-gray-400">航空券・ホテル・チケットの予約リンクをまとめておけます</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-md border border-line bg-white p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-gray-900">{l.label}</p>
                {l.url && <p className="truncate text-[11px] text-gray-400">{l.url}</p>}
              </div>
              {l.url && (
                <a
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-navy hover:bg-gray-50"
                >
                  <ExternalLink className="size-3.5" />
                  開く
                </a>
              )}
              <button onClick={() => remove(l.id)} className="shrink-0 text-gray-300 hover:text-rose-500" title="削除">
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---- 持ち物（旅行全体）----
function PackingTab({ trip }: { trip: Trip }) {
  const [items, setItems] = useState<TripPackingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [newItem, setNewItem] = useState("");

  const reload = useCallback(async () => {
    setItems(await listTripPacking(trip.id));
    setLoading(false);
  }, [trip.id]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function add() {
    if (!newItem.trim()) return;
    const created = await addTripPacking(trip.id, newItem.trim(), items.length);
    setItems((prev) => [...prev, created]);
    setNewItem("");
  }

  async function toggle(it: TripPackingItem) {
    await toggleTripPacking(it.id, !it.checked);
    setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, checked: !x.checked } : x)));
  }

  async function remove(it: TripPackingItem) {
    await deleteTripPacking(it.id);
    setItems((prev) => prev.filter((x) => x.id !== it.id));
  }

  const field = "w-full rounded-md border border-line bg-gray-50 px-3 py-2.5 text-sm outline-none focus:border-brand";
  const done = items.filter((i) => i.checked).length;

  if (loading) return <p className="py-16 text-center text-sm text-gray-400">読み込み中…</p>;

  return (
    <section className="space-y-4 p-4">
      <div className="rounded-md border border-line bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-gray-700">持ち物リスト（旅行全体）</h2>
          {items.length > 0 && (
            <span className="tnum text-xs font-bold text-gray-400">
              {done} / {items.length}
            </span>
          )}
        </div>
        {items.length === 0 ? (
          <p className="py-6 text-center text-xs text-gray-400">
            パスポート・充電器など、旅行全体の持ち物を下から追加できます
          </p>
        ) : (
          <ul className="space-y-1.5">
            {items.map((it) => (
              <li key={it.id} className="flex items-center gap-2">
                <button
                  onClick={() => toggle(it)}
                  className={`flex size-5 shrink-0 items-center justify-center rounded border ${
                    it.checked ? "border-brand bg-brand text-white" : "border-gray-300 bg-white"
                  }`}
                >
                  {it.checked && <Check className="size-3.5" />}
                </button>
                <span className={`flex-1 text-sm ${it.checked ? "text-gray-400 line-through" : "text-gray-800"}`}>
                  {it.label}
                </span>
                <button onClick={() => remove(it)} className="text-gray-300 hover:text-rose-500">
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex gap-2">
          <input
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="持ち物を追加（例: パスポート）"
            className={field}
          />
          <button onClick={add} className="shrink-0 rounded-md bg-navy px-3 text-white hover:opacity-90">
            <Plus className="size-5" />
          </button>
        </div>
      </div>
    </section>
  );
}

// ---- 現地（国の基本情報）----
function CountryInfoTab({ spots }: { spots: Spot[] }) {
  // スポットの住所から国コードを推定（最初に見つかったもの）
  let code: string | null = null;
  for (const s of spots) {
    code = countryCodeFromAddress(s.address);
    if (code) break;
  }
  const info = code ? countryInfo(code) : null;

  if (!code) {
    return (
      <section className="p-4">
        <div className="rounded-md border border-dashed border-line bg-white py-14 text-center">
          <Globe className="mx-auto mb-2 size-6 text-gray-300" />
          <p className="text-sm font-bold text-gray-600">まだ行き先がわかりません</p>
          <p className="mt-1 text-xs text-gray-400">
            マップでスポットを登録すると、その国のことばが出ます
          </p>
        </div>
      </section>
    );
  }

  return <CountryPhrases code={code} info={info} />;
}

function CountryPhrases({
  code,
  info,
}: {
  code: string;
  info: ReturnType<typeof countryInfo>;
}) {
  const groups = info?.phraseGroups ?? [];
  const [sel, setSel] = useState(0);
  const current = groups[sel] ?? groups[0];

  return (
    <section className="space-y-3 p-4">
      {/* 国ヘッダー */}
      <div className="flex items-center gap-3 rounded-md border border-line bg-white p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={flagUrl(code)}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-9 w-14 shrink-0 rounded border border-line object-cover"
        />
        <div>
          <p className="text-[11px] font-bold text-gray-400">現地のことば</p>
          <h2 className="text-lg font-bold text-gray-900">
            {info ? `${info.name}${info.language ? `（${info.language}）` : ""}` : code.toUpperCase()}
          </h2>
        </div>
      </div>

      {groups.length > 0 ? (
        <>
          {/* カテゴリ選択タブ（横スクロール） */}
          <div className="flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {groups.map((g, i) => (
              <button
                key={g.title}
                onClick={() => setSel(i)}
                className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold ${
                  i === sel
                    ? "bg-brand text-white"
                    : "border border-line bg-white text-gray-500 hover:bg-gray-50"
                }`}
              >
                {g.title}
              </button>
            ))}
          </div>

          {/* 選択中カテゴリのフレーズ */}
          <div className="overflow-hidden rounded-md border border-line bg-white">
            {current.items.map((p, i) => (
              <div
                key={p.ja + i}
                className={`flex items-center justify-between gap-3 px-4 py-2.5 ${
                  i > 0 ? "border-t border-line" : ""
                }`}
              >
                <span className="shrink-0 text-[13px] text-gray-500">{p.ja}</span>
                <span className="text-right text-sm font-bold text-gray-900">{p.local}</span>
              </div>
            ))}
          </div>

          <p className="px-1 text-[11px] leading-relaxed text-gray-400">
            ※ カッコ内は読み方の目安です。発音は現地で少し違うことがあります。
          </p>
        </>
      ) : (
        <div className="rounded-md border border-dashed border-line bg-white py-10 text-center">
          <p className="text-sm font-bold text-gray-600">この国のフレーズは準備中です</p>
          <p className="mt-1 text-xs text-gray-400">
            「こんにちは」「ありがとう」などは現地で調べてみてください
          </p>
        </div>
      )}
    </section>
  );
}
