import React from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Stat } from "@/src/components/ops";
import { Badge, Button, Card, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

const TONE: Record<string, "gold" | "success" | "error" | "neutral" | "info"> = { pending: "gold", available: "success", requested: "info", processing: "info", paid: "neutral", reversed: "error" };

function Earnings() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["expert-earnings"], queryFn: () => api("/expert/earnings") });
  const d = q.data;
  return (
    <View style={styles.root}>
      <ScreenHeader title="Earnings" subtitle="Transparent breakdown from your transactions" />
      {!d ? <LoadingView /> : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.link} />}>
          <Card testID="earnings-summary">
            <View style={styles.grid}>
              <Stat testID="earn-gross" label="Gross service amount" value={d.summary.gross} />
              <Stat testID="earn-commission" label="Platform commission" value={d.summary.commission} />
              <Stat testID="earn-refunds" label="Refunds & reversals" value={d.summary.refunds} />
              <Stat testID="earn-other" label="Other deductions" value={d.summary.other_deductions} />
              {d.summary.adjustments !== 0 && <Stat testID="earn-adjust" label="Post-payout adjustments" value={d.summary.adjustments} />}
              <Stat testID="earn-net" label="Net earnings" value={d.summary.net} />
            </View>
            <View style={styles.grid}>
              <Stat testID="earn-pending" label="Pending" value={d.summary.pending} />
              <Stat testID="earn-available" label="Available for payout" value={d.summary.available} />
              <Stat testID="earn-requested" label="Requested" value={d.summary.requested} />
              <Stat testID="earn-processing" label="Processing" value={d.summary.processing} />
              <Stat testID="earn-paid" label="Paid out" value={d.summary.paid_out} />
            </View>
            <Txt variant="caption" testID="earn-reconcile" color={d.summary.reconciles ? colors.success : colors.error}>
              {d.summary.reconciles ? "✓ Net earnings = pending + available + requested + processing + paid out" : "Totals don't reconcile — contact support"}
            </Txt>
            <Button testID="earnings-payouts-button" title="Payouts" small icon="cash-outline" onPress={() => router.push("/payouts")} />
          </Card>
          {d.notes.map((n: string) => <Txt key={n} variant="caption">{n}</Txt>)}

          <Txt variant="h2">Transactions</Txt>
          {d.items.length === 0 && <Txt variant="caption">No earnings yet.</Txt>}
          {d.items.map((e: any) => (
            <Card key={e.id} testID={`earning-${e.id}`}>
              <View style={styles.between}>
                <Txt variant="h3" style={{ flex: 1 }}>{e.service_title}</Txt>
                <Badge label={e.settlement_label} tone={TONE[e.settlement] ?? "neutral"} />
              </View>
              <Txt variant="caption">Ref {e.booking_ref ?? e.id.slice(0, 8)} · {e.source} · {formatIST(e.created_at)}</Txt>
              <View style={styles.line}><Txt variant="body">Gross</Txt><Txt variant="body">{formatPaise(e.gross)}</Txt></View>
              <View style={styles.line}>
                <Txt variant="body" testID={`earning-rate-${e.id}`}>
                  Platform commission {e.commission?.rate ?? 0}%{e.commission?.basis === "zero_commission_plan" ? ` · Zero Commission (${e.commission.plan_name})` : ""}
                </Txt>
                <Txt variant="body">−{formatPaise(e.commission?.amount ?? 0)}</Txt>
              </View>
              {e.deductions.map((x: any) => (
                <View key={x.ref} style={styles.line}><Txt variant="body">Customer refund ({x.ref})</Txt><Txt variant="body">{formatPaise(x.amount)}</Txt></View>
              ))}
              <Txt variant="caption">Other deductions: none (payment-processing fees and GST are not charged to experts on this transaction)</Txt>
              <View style={styles.line}><Txt variant="h3">Net</Txt><Txt variant="h3" color={colors.link}>{formatPaise(e.net)}</Txt></View>
              {e.available_on && <Txt variant="caption">Available from {formatIST(e.available_on)}</Txt>}
              {e.payout_ref && <Txt variant="caption">Payout {e.payout_ref}</Txt>}
            </Card>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

export default function Page() {
  return <Guard roles={["expert"]}><Earnings /></Guard>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  line: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
});
