import React from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Badge, Button, Card, EmptyState, ErrorView, IconButton, LoadingView, ScreenHeader, StatusBadge, Txt } from "@/src/components/ui";

export default function Packs() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-packs"], queryFn: () => api<any[]>("/admin/packs") });

  const move = async (i: number, d: number) => {
    const ids = (q.data ?? []).map((p) => p.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      await api("/admin/packs/reorder", { method: "POST", body: { ids } });
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Recharge packs" right={<Button testID="packs-create-button" title="New" small icon="add" onPress={() => router.push("/admin/pack/new")} />} />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          testID="admin-packs-list"
          data={q.data}
          keyExtractor={(p) => p.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ListEmptyComponent={<EmptyState icon="pricetags-outline" title="No packs yet" message="Create your first recharge pack." />}
          renderItem={({ item: p, index }) => (
            <Card testID={`admin-pack-${p.id}`}>
              <View style={styles.row}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Txt variant="h3">{p.name}</Txt>
                  <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                    <StatusBadge status={p.active ? "active" : "inactive"} />
                    {p.recommended && <Badge label="Recommended" tone="gold" />}
                    {p.offer_type === "one_time" && <Badge label="One-time" tone="info" />}
                    {p.eligibility !== "all" && <Badge label={p.eligibility === "selected" ? "Selected customers" : "New customers"} />}
                  </View>
                </View>
                <IconButton testID={`pack-up-${p.id}`} icon="chevron-up" onPress={() => move(index, -1)} />
                <IconButton testID={`pack-down-${p.id}`} icon="chevron-down" onPress={() => move(index, 1)} />
              </View>
              <Txt variant="caption">
                Pays {formatPaise(p.quote.total_payable)} · Credit {formatPaise(p.credit_amount)} · Cashback {formatPaise(p.quote.cashback_amount)} · Redeemed {p.redemptions}
                {p.total_limit ? `/${p.total_limit}` : ""}
              </Txt>
              {(p.starts_at || p.ends_at) && <Txt variant="caption">Valid {formatIST(p.starts_at)} → {formatIST(p.ends_at)}</Txt>}
              <Button testID={`pack-edit-${p.id}`} title="Edit" small variant="ghost" onPress={() => router.push(`/admin/pack/${p.id}`)} />
            </Card>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
