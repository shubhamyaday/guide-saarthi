import React, { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise, newRequestId } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { useToast } from "@/src/toast";
import { colors, radius, spacing } from "@/src/theme";
import { Breakdown, LedgerRow } from "@/src/components/finance";
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorView, LoadingView, SectionHeader, Sheet, Txt } from "@/src/components/ui";

export default function Wallet() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const w = useQuery({ queryKey: ["wallet"], queryFn: () => api("/wallet") });
  const packs = useQuery({ queryKey: ["wallet-packs"], queryFn: () => api<any[]>("/wallet/packs") });
  const [sel, setSel] = useState<any>(null);
  const [reqId, setReqId] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("all");

  const buy = async () => {
    setBusy(true);
    try {
      const o = await api("/wallet/orders", { method: "POST", body: { pack_id: sel.id, client_request_id: reqId } });
      setSel(null);
      router.push({ pathname: "/checkout/[id]", params: { id: o.id, url: o.checkout_url } });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const refresh = () => {
    w.refetch();
    packs.refetch();
  };
  const ledger = (w.data?.ledger ?? []).filter((e: any) => filter === "all" || e.fund === filter);
  const offers = (packs.data ?? []).filter((p) => p.offer_type === "one_time");
  const regular = (packs.data ?? []).filter((p) => p.offer_type !== "one_time");

  const PackCard = ({ p }: { p: any }) => (
    <Card testID={`pack-${p.id}`} style={p.recommended ? styles.recommended : undefined}>
      <View style={styles.between}>
        <Txt variant="h3">{p.name}</Txt>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {p.recommended && <Badge label="Recommended" tone="gold" icon="star" testID={`pack-recommended-${p.id}`} />}
          {p.offer_type === "one_time" && <Badge label="One-time offer" tone="info" />}
        </View>
      </View>
      {!!p.description && <Txt variant="body">{p.description}</Txt>}
      <View style={styles.between}>
        <View>
          <Txt variant="caption">You get</Txt>
          <Txt variant="title">{formatPaise(p.quote.credit_amount)}</Txt>
          {p.quote.cashback_amount > 0 && <Txt variant="caption" color={colors.brandSecondary}>+ {formatPaise(p.quote.cashback_amount)} cashback</Txt>}
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Txt variant="caption">Pay</Txt>
          <Txt variant="h2" color={colors.link}>{formatPaise(p.quote.total_payable)}</Txt>
          <Txt variant="caption">incl. fees & taxes</Txt>
        </View>
      </View>
      {p.ends_at && <Txt variant="caption">Offer ends {formatIST(p.ends_at)}</Txt>}
      {p.eligible ? (
        <Button testID={`pack-buy-${p.id}`} title="Review & pay" small onPress={() => (setReqId(newRequestId()), setSel(p))} />
      ) : (
        <Txt variant="caption" color={colors.error}>{p.reason}</Txt>
      )}
    </Card>
  );

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Txt variant="title">Wallet</Txt>
      </View>
      {w.isLoading ? (
        <LoadingView />
      ) : w.isError ? (
        <ErrorView onRetry={refresh} />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: bottomChrome + spacing.xl }]}
          refreshControl={<RefreshControl tintColor={colors.link} refreshing={w.isRefetching} onRefresh={refresh} />}
        >
          <View style={styles.balance} testID="wallet-balance-card">
            <Txt variant="caption" color={colors.onSurfaceSecondary}>Available balance</Txt>
            <Txt variant="display" testID="wallet-balance-total">{formatPaise(w.data.balance.total)}</Txt>
            <View style={styles.split}>
              <View>
                <Txt variant="caption" color={colors.onSurfaceSecondary}>Paid credit</Txt>
                <Txt variant="h3" testID="wallet-balance-paid">{formatPaise(w.data.balance.paid)}</Txt>
              </View>
              <View>
                <Txt variant="caption" color={colors.onSurfaceSecondary}>Promotional cashback</Txt>
                <Txt variant="h3" color={colors.brandSecondary} testID="wallet-balance-promo">{formatPaise(w.data.balance.promo)}</Txt>
              </View>
            </View>
            {w.data.promo_lots.filter((l: any) => l.expires_at).slice(0, 2).map((l: any) => (
              <Txt key={l.lot_id} variant="caption" color={colors.onSurfaceSecondary}>{formatPaise(l.remaining)} cashback expires {formatIST(l.expires_at)}</Txt>
            ))}
            <Txt variant="caption" color={colors.onSurfaceSecondary}>
              Spending order: cashback first (up to {w.data.settings.promo_max_usage_percent}% of a booking), then paid credit. Cashback can't be withdrawn.
            </Txt>
          </View>

          {packs.isLoading ? (
            <LoadingView />
          ) : (packs.data ?? []).length === 0 ? (
            <Card><EmptyState testID="wallet-no-packs" icon="wallet-outline" title="Recharge packs coming soon" message="Top-up options will appear here once published." /></Card>
          ) : (
            <>
              {offers.length > 0 && <SectionHeader title="Offers for you" />}
              {offers.map((p) => <PackCard key={p.id} p={p} />)}
              {regular.length > 0 && <SectionHeader title="Recharge packs" />}
              {regular.map((p) => <PackCard key={p.id} p={p} />)}
            </>
          )}

          <SectionHeader title="Transactions" />
          <ChipRow style={{ marginHorizontal: -spacing.lg }}>
            {["all", "paid", "promo"].map((f) => (
              <Chip key={f} testID={`wallet-ledger-filter-${f}`} label={f === "all" ? "All" : f === "paid" ? "Paid credit" : "Cashback"} selected={filter === f} onPress={() => setFilter(f)} />
            ))}
          </ChipRow>
          <Card style={{ paddingVertical: 0 }}>
            {ledger.length === 0 ? (
              <EmptyState testID="wallet-ledger-empty" icon="receipt-outline" title="No transactions yet" />
            ) : (
              ledger.map((e: any) => <LedgerRow key={e.id} e={e} />)
            )}
          </Card>
          <Button testID="wallet-payments-history" title="Top-up payment history" variant="ghost" small onPress={() => router.push("/payments")} />
        </ScrollView>
      )}
      <Sheet visible={!!sel} onClose={() => setSel(null)} title={sel?.name ?? ""} testID="pack-confirm-sheet">
        {sel && <Breakdown q={sel.quote} />}
        <Txt variant="caption">You'll pay securely with Razorpay. Your wallet is credited only after the payment is verified.</Txt>
        <Button testID="pack-confirm-pay-button" title={sel ? `Pay ${formatPaise(sel.quote.total_payable)}` : "Pay"} loading={busy} onPress={buy} />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
  balance: { backgroundColor: colors.brandPrimary, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.sm, borderWidth: 1, borderColor: "#E9D8B8" },
  split: { flexDirection: "row", justifyContent: "space-between" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  recommended: { borderColor: colors.brandPrimary, borderWidth: 1.5 },
});
