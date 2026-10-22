import React from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { usesNativeTabs } from "@/src/navigation";
import { colors, spacing } from "@/src/theme";
import { Badge, Card, Txt } from "@/src/components/ui";

const LINKS = [
  { href: "/admin/packs", icon: "pricetags-outline", title: "Recharge packs & offers", caption: "Create, edit, reorder, recommend, one-time offers, cashback" },
  { href: "/admin/finance-settings", icon: "options-outline", title: "Fees, tax & policies", caption: "Platform fee, GST, cashback usage, cancellation policy" },
  { href: "/admin/payments", icon: "card-outline", title: "Payments", caption: "Top-up payments, statuses and refunds" },
  { href: "/admin/ledger", icon: "list-outline", title: "Wallet ledger", caption: "Search transactions, adjust balances" },
  { href: "/admin/bookings", icon: "calendar-outline", title: "Bookings", caption: "Search, cancellations, refunds, disputes" },
  { href: "/admin/customers", icon: "person-outline", title: "Customers", caption: "Accounts, password resets, suspension" },
  { href: "/admin/commerce", icon: "trending-up-outline", title: "Commission, plans & session billing", caption: "Standard commission, Zero Commission plans, call/chat rules" },
  { href: "/admin/promotions", icon: "megaphone-outline", title: "Visibility products", caption: "Promotion prices, durations, eligibility, inventory" },
  { href: "/admin/payouts", icon: "cash-outline", title: "Expert payouts", caption: "Payout queue, settlement records, export" },
  { href: "/admin/reconciliation", icon: "calculator-outline", title: "Reconciliation report", caption: "Payments, ledger, commission, earnings and payouts cross-checks" },
  { href: "/sessions", icon: "call-outline", title: "Sessions", caption: "Call & chat history and billing reconciliation" },
  { href: "/admin/audit", icon: "shield-outline", title: "Audit log", caption: "Important financial changes by admins" },
] as const;

export default function Finance() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const rz = useQuery({ queryKey: ["rzp-status"], queryFn: () => api("/admin/finance/razorpay-status") });
  const r = rz.data;
  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Txt variant="title">Finance</Txt>
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottomChrome + spacing.xl }]}>
        <Card testID="razorpay-status-card">
          <View style={styles.row}>
            <Txt variant="h3" style={{ flex: 1 }}>Razorpay</Txt>
            {r && <Badge label={r.configured ? `Configured · ${r.mode.toUpperCase()}` : "Not configured"} tone={r.configured ? (r.mode === "live" ? "error" : "success") : "error"} testID="razorpay-mode-badge" />}
          </View>
          {r && (
            <>
              <Txt variant="caption">Key: {r.key_id_masked || "—"} · Webhook secret: {r.webhook_secret_configured ? "set" : "missing"}</Txt>
              <Txt variant="caption">Webhook URL: {process.env.EXPO_PUBLIC_BACKEND_URL}{r.webhook_path}</Txt>
              <Txt variant="caption">Events: {r.webhook_events.join(", ")} · Last webhook: {r.last_webhook_at ?? "none received"}</Txt>
              {r.mode === "live" && <Txt variant="caption" color={colors.error}>LIVE keys are active — payments charge real money.</Txt>}
            </>
          )}
        </Card>
        {LINKS.map((l) => (
          <Pressable key={l.href} testID={`finance-link-${l.href.split("/").pop()}`} onPress={() => router.push(l.href as any)}>
            <Card style={styles.row}>
              <Ionicons name={l.icon as any} size={22} color={colors.link} />
              <View style={{ flex: 1 }}>
                <Txt variant="h3">{l.title}</Txt>
                <Txt variant="caption">{l.caption}</Txt>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Card>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
});
