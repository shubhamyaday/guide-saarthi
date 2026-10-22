import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { BOOKING_STATUS, formatIST, formatPaise, PAYMENT_STATUS, serviceTypeInfo } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { Badge, Card, Txt } from "@/src/components/ui";

export function LedgerRow({ e, showUser }: { e: any; showUser?: boolean }) {
  const credit = e.direction === "credit";
  return (
    <View style={st.row} testID={`ledger-row-${e.id}`}>
      <View style={[st.icon, { backgroundColor: credit ? colors.successSoft : colors.errorSoft }]}>
        <Ionicons name={credit ? "arrow-down" : "arrow-up"} size={16} color={credit ? colors.success : colors.error} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="h3" numberOfLines={1}>
          {e.label}
        </Txt>
        <Txt variant="caption" numberOfLines={2}>
          {e.description}
        </Txt>
        <View style={st.meta}>
          <Badge label={e.fund === "promo" ? "Promotional" : "Paid credit"} tone={e.fund === "promo" ? "gold" : "info"} />
          {!!e.ref_code && <Badge label={e.ref_code} />}
        </View>
        <Txt variant="caption">
          {e.id} · {formatIST(e.created_at)}
          {showUser && e.user_email ? ` · ${e.user_email}` : ""}
        </Txt>
        {!!e.expires_at && credit && e.fund === "promo" && <Txt variant="caption" color={colors.brandSecondary}>Expires {formatIST(e.expires_at)}</Txt>}
      </View>
      <Txt variant="h3" color={credit ? colors.success : colors.error}>
        {credit ? "+" : "−"}
        {formatPaise(e.amount)}
      </Txt>
    </View>
  );
}

export function BookingRow({ b, showCustomer }: { b: any; showCustomer?: boolean }) {
  const router = useRouter();
  const s = BOOKING_STATUS[b.status] ?? { label: b.status, tone: "neutral" as const };
  return (
    <Pressable testID={`booking-row-${b.id}`} onPress={() => router.push(`/booking/${b.id}`)}>
      <Card>
        <View style={st.between}>
          <Badge label={s.label} tone={s.tone} testID={`booking-status-${b.id}`} />
          <Txt variant="h3" color={colors.brandPrimary}>
            {formatPaise(b.amount)}
          </Txt>
        </View>
        <Txt variant="h3">{b.service?.title}</Txt>
        <Txt variant="caption">
          {b.ref} · {serviceTypeInfo(b.service?.service_type).short} · {showCustomer ? b.customer_name : b.expert_name}
        </Txt>
        {b.slot_start && (
          <Txt variant="caption" color={colors.brandSecondary}>
            Session: {formatIST(b.slot_start)}
          </Txt>
        )}
        <Txt variant="caption">
          Booked {formatIST(b.created_at)} · Payment: {PAYMENT_STATUS[b.payment_status] ?? b.payment_status}
        </Txt>
      </Card>
    </Pressable>
  );
}

export function PaymentRow({ p, onPress, showUser }: { p: any; onPress?: () => void; showUser?: boolean }) {
  const tone = p.status === "paid" ? "success" : p.status === "failed" || p.status === "cancelled" ? "error" : "gold";
  return (
    <Pressable testID={`payment-row-${p.id}`} onPress={onPress}>
      <Card>
        <View style={st.between}>
          <Badge label={PAYMENT_STATUS[p.status] ?? p.status} tone={tone as any} />
          <Txt variant="h3" color={colors.brandPrimary}>
            {formatPaise(p.quote?.total_payable)}
          </Txt>
        </View>
        <Txt variant="h3">{p.pack_name}</Txt>
        <Txt variant="caption">
          {p.ref} · {formatIST(p.created_at)}
          {showUser ? ` · ${p.user_email}` : ""}
        </Txt>
        {!!p.failure_reason && p.status !== "paid" && <Txt variant="caption" color={colors.error}>{p.failure_reason}</Txt>}
      </Card>
    </Pressable>
  );
}

export function Breakdown({ q }: { q: any }) {
  const rows: [string, string][] = [
    ["Recharge amount", formatPaise(q.base_amount)],
    [`Platform fee${q.platform_fee_rule?.type === "percent" ? ` (${q.platform_fee_rule.value}%)` : ""}`, formatPaise(q.platform_fee)],
    [`${q.tax_label} (${q.tax_percent}% on ${q.tax_on === "fee" ? "platform fee" : "total"})`, formatPaise(q.tax)],
  ];
  return (
    <View style={{ gap: 6 }} testID="price-breakdown">
      {rows.map(([k, v]) => (
        <View key={k} style={st.between}>
          <Txt variant="body">{k}</Txt>
          <Txt variant="body">{v}</Txt>
        </View>
      ))}
      <View style={[st.between, st.total]}>
        <Txt variant="h3">Total payable</Txt>
        <Txt variant="h3" color={colors.brandPrimary} testID="price-total-payable">
          {formatPaise(q.total_payable)}
        </Txt>
      </View>
      <View style={st.between}>
        <Txt variant="caption">Paid wallet credit</Txt>
        <Txt variant="caption" color={colors.onSurface}>{formatPaise(q.credit_amount)}</Txt>
      </View>
      {q.cashback_amount > 0 && (
        <View style={st.between}>
          <Txt variant="caption">Promotional cashback</Txt>
          <Txt variant="caption" color={colors.brandSecondary}>+{formatPaise(q.cashback_amount)}</Txt>
        </View>
      )}
      {q.cashback_amount > 0 && (
        <Txt variant="caption">
          Cashback {q.cashback_expiry_days ? `expires ${q.cashback_expiry_days} days after credit` : "does not expire"}. It is used before paid credit, can't be withdrawn
          {q.cashback_terms ? `. ${q.cashback_terms}` : ""}
        </Txt>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: "row", gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider, alignItems: "flex-start" },
  icon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  meta: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  total: { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: spacing.sm, marginTop: 4 },
});
