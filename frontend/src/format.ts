// All displayed dates/times use Indian Standard Time (UTC+05:30). Timestamps are stored in UTC ISO.
const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function formatIST(iso?: string | null, withTime = true): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const d = new Date(t + IST_OFFSET_MS);
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (!withTime) return date;
  const h = d.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${date}, ${h12}:${pad(d.getUTCMinutes())} ${h < 12 ? "AM" : "PM"} IST`;
}

// Calendar date (no time zone) like 1990-03-12 -> 12 Mar 1990
export function formatDob(ymd?: string | null) {
  if (!ymd) return "—";
  const [y, m, d] = ymd.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function formatTime12(hhmm?: string | null) {
  if (!hhmm) return "Unknown";
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
}

// UI date "DD/MM/YYYY" <-> API "YYYY-MM-DD"
export function dobToApi(v: string): string | null {
  const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const d = new Date(Date.UTC(+yyyy, +mm - 1, +dd));
  if (d.getUTCDate() !== +dd || d.getUTCMonth() !== +mm - 1) return null;
  return `${yyyy}-${mm}-${dd}`;
}
export function dobFromApi(v?: string | null) {
  if (!v) return "";
  const [y, m, d] = v.split("-");
  return `${d}/${m}/${y}`;
}
export function maskDate(v: string) {
  const digits = v.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}
export function maskTime(v: string) {
  const digits = v.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

export type ServiceType = "voice_per_min" | "chat_per_min" | "scheduled" | "digital" | "other";

export const SERVICE_TYPES: { value: ServiceType; label: string; short: string; icon: string; perMinute: boolean }[] = [
  { value: "voice_per_min", label: "Voice consultation (per minute)", short: "Voice call", icon: "call-outline", perMinute: true },
  { value: "chat_per_min", label: "Chat consultation (per minute)", short: "Chat", icon: "chatbubble-ellipses-outline", perMinute: true },
  { value: "scheduled", label: "Scheduled consultation", short: "Scheduled", icon: "calendar-outline", perMinute: false },
  { value: "digital", label: "Digital deliverable (report)", short: "Report", icon: "document-text-outline", perMinute: false },
  { value: "other", label: "Other bookable service", short: "Booking", icon: "sparkles-outline", perMinute: false },
];

export function serviceTypeInfo(t: string) {
  return SERVICE_TYPES.find((s) => s.value === t) ?? SERVICE_TYPES[4];
}

export function formatINR(n?: number | null) {
  if (n === null || n === undefined) return "";
  const fixed = Number.isInteger(n) ? String(n) : n.toFixed(2);
  const [int, dec] = fixed.split(".");
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `₹${rest ? rest + "," : ""}${last3}${dec ? "." + dec : ""}`;
}

export function formatPaise(p?: number | null) {
  if (p === null || p === undefined) return "";
  return formatINR(Math.round(p) / 100);
}

export const BOOKING_STATUS: Record<string, { label: string; tone: "gold" | "success" | "error" | "neutral" | "info" }> = {
  pending_payment: { label: "Pending payment", tone: "gold" },
  confirmed: { label: "Confirmed", tone: "info" },
  accepted: { label: "Accepted", tone: "success" },
  in_progress: { label: "In progress", tone: "info" },
  completed: { label: "Completed", tone: "success" },
  cancellation_requested: { label: "Cancellation requested", tone: "gold" },
  cancelled: { label: "Cancelled", tone: "error" },
  rejected: { label: "Rejected", tone: "error" },
  refunded: { label: "Refunded", tone: "neutral" },
};

export const PAYMENT_STATUS: Record<string, string> = {
  created: "Awaiting payment",
  pending: "Pending confirmation",
  paid: "Paid",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
  partially_refunded: "Partially refunded",
  refund_processing: "Refund processing",
};

export function newRequestId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function priceLabel(s: { price: number; service_type: string }) {
  return `${formatINR(s.price)}${serviceTypeInfo(s.service_type).perMinute ? "/min" : ""}`;
}

export function durationLabel(s: { service_type: string; duration_minutes?: number | null; delivery_time?: string }) {
  if (s.service_type === "digital") return s.delivery_time ? `Delivery: ${s.delivery_time}` : "";
  if (s.duration_minutes) return `${s.duration_minutes} min`;
  return s.delivery_time || "";
}

export const SEX_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
  { value: "decline", label: "Prefer not to say" },
];
