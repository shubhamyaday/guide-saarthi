import React from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { PaymentRow } from "@/src/components/finance";
import { EmptyState, ErrorView, LoadingView, ScreenHeader } from "@/src/components/ui";

function Payments() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["my-payments"], queryFn: () => api<any[]>("/wallet/payments") });
  return (
    <View style={styles.root}>
      <ScreenHeader title="Top-up payments" />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          data={q.data}
          keyExtractor={(p) => p.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ListEmptyComponent={<EmptyState icon="card-outline" title="No payments yet" />}
          renderItem={({ item }) => <PaymentRow p={item} onPress={() => router.push({ pathname: "/checkout/[id]", params: { id: item.id } })} />}
        />
      )}
    </View>
  );
}

export default function Page() {
  return (
    <Guard roles={["customer"]}>
      <Payments />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
});
