import React from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { Badge, Card, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

const label = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function Group({ title, data }: { title: string; data: Record<string, number> }) {
  return (
    <Card>
      <Txt variant="h3">{title}</Txt>
      {Object.entries(data).map(([k, v]) => (
        <View key={k} style={styles.line}>
          <Txt variant="body" style={{ flex: 1 }}>{label(k)}</Txt>
          <Txt variant="body" color={colors.onSurface}>{k.endsWith("count") ? v : formatPaise(v)}</Txt>
        </View>
      ))}
    </Card>
  );
}

export default function Reconciliation() {
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-reconciliation"], queryFn: () => api("/admin/reconciliation") });
  const d = q.data;
  return (
    <View style={styles.root}>
      <ScreenHeader title="Reconciliation" subtitle={d ? `Generated ${formatIST(d.generated_at)}` : undefined} />
      {!d ? <LoadingView /> : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.link} />}>
          <Card testID="recon-checks">
            <Txt variant="h3">Ledger checks</Txt>
            {d.checks.map((c: any) => (
              <View key={c.name} style={{ gap: 2 }} testID={`recon-check-${c.ok ? "ok" : "diff"}`}>
                <View style={styles.line}>
                  <Txt variant="body" style={{ flex: 1 }}>{c.name}</Txt>
                  <Badge label={c.ok ? "Matches" : `Diff ${formatPaise(c.difference)}`} tone={c.ok ? "success" : "error"} />
                </View>
                <Txt variant="caption">Ledger {formatPaise(c.ledger)} · Source {formatPaise(c.source)} · {c.explain}</Txt>
              </View>
            ))}
          </Card>
          <Group title="Customer payments" data={d.customer_payments} />
          <Group title="Wallet ledger" data={d.wallet} />
          <Group title="Service charges" data={d.service_charges} />
          <Group title="Platform revenue (ex GST)" data={d.revenue} />
          <Group title="Expert earnings & payouts" data={d.experts} />
          <Txt variant="caption">{d.note}</Txt>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  line: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
