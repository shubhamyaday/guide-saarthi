import React from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { Card, EmptyState, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function Audit() {
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-audit"], queryFn: () => api<any[]>("/admin/audit") });
  return (
    <View style={styles.root}>
      <ScreenHeader title="Audit log" />
      {q.isLoading ? (
        <LoadingView />
      ) : (
        <FlatList
          data={q.data}
          keyExtractor={(a) => a.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ListEmptyComponent={<EmptyState icon="shield-outline" title="No changes logged yet" />}
          renderItem={({ item: a }) => (
            <Card>
              <Txt variant="h3">{a.action}</Txt>
              <Txt variant="caption">{a.target} · {a.admin_email} · {formatIST(a.created_at)}</Txt>
            </Card>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  list: { padding: spacing.lg, gap: spacing.sm, maxWidth: 800, width: "100%", alignSelf: "center" },
});
