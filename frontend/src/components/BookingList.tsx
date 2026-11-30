import React, { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { BOOKING_STATUS } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { BookingRow } from "@/src/components/finance";
import { Chip, ChipRow, EmptyState, ErrorView, Field, LoadingView, Txt } from "@/src/components/ui";

// Shared booking list for customers, experts (tab screens) and admins (stack screen).
export function BookingList({ title, bottom, showCustomer, search, header }: { title: string; bottom: number; showCustomer?: boolean; search?: boolean; header?: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const path = `/bookings?status=${status}&q=${encodeURIComponent(text.trim())}`;
  const q = useQuery({ queryKey: ["bookings", path], queryFn: () => api<any[]>(path) });
  return (
    <View style={styles.root}>
      {header ?? (
        <View style={[styles.pad, { paddingTop: insets.top + spacing.sm }]}>
          <Txt variant="title">{title}</Txt>
        </View>
      )}
      <View style={styles.headerBox}>
        {search && (
          <View style={styles.pad}>
            <Field testID="bookings-search-input" placeholder="Search reference, service, customer or email" value={text} onChangeText={setText} autoCapitalize="none" />
          </View>
        )}
        <ChipRow>
          <Chip testID="bookings-filter-all" label="All" selected={!status} onPress={() => setStatus("")} />
          {Object.entries(BOOKING_STATUS)
            .filter(([k]) => k !== "refunded")
            .map(([k, v]) => (
              <Chip key={k} testID={`bookings-filter-${k}`} label={v.label} selected={status === k} onPress={() => setStatus(k)} />
            ))}
        </ChipRow>
      </View>
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          testID="bookings-list"
          data={q.data}
          keyExtractor={(b) => b.id}
          keyboardShouldPersistTaps="handled"
          onRefresh={() => void q.refetch()}
          refreshing={q.isRefetching}
          contentContainerStyle={[styles.list, { paddingBottom: bottom + spacing.xl }]}
          ListEmptyComponent={<EmptyState testID="bookings-empty" icon="calendar-outline" title="No bookings" message={status ? "Nothing with this status." : "Bookings will appear here."} />}
          renderItem={({ item }) => <BookingRow b={item} showCustomer={showCustomer} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  pad: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  headerBox: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
});
