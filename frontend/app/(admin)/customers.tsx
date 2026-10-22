import React, { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { TempPasswordSheet } from "@/src/components/TempPasswordSheet";
import { Button, Card, EmptyState, ErrorView, Field, LoadingView, Sheet, StatusBadge, Txt } from "@/src/components/ui";

export default function Customers() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [q, setQ] = useState("");
  const list = useQuery({ queryKey: ["admin-customers", q], queryFn: () => api<any[]>(`/admin/customers?q=${encodeURIComponent(q)}`) });
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reset = async (c: any) => {
    setConfirmReset(null);
    setBusy(c.id);
    try {
      const r = await api(`/admin/users/${c.id}/reset-password`, { method: "POST" });
      setTemp({ email: r.email, password: r.temporary_password });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (c: any) => {
    setBusy(c.id);
    try {
      const next = c.account_status === "active" ? "suspended" : "active";
      await api(`/admin/users/${c.id}/account-status`, { method: "POST", body: { account_status: next } });
      await queryClient.invalidateQueries({ queryKey: ["admin-customers"] });
      queryClient.invalidateQueries({ queryKey: ["admin-summary"] });
      toast(next === "active" ? "Account activated" : "Account suspended", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Txt variant="title">Customers</Txt>
        <Field testID="customers-search-input" placeholder="Search name or email" value={q} onChangeText={setQ} autoCapitalize="none" />
        <Txt variant="caption">Birth details are private to each customer and not shown here.</Txt>
      </View>
      {list.isLoading ? (
        <LoadingView />
      ) : list.isError ? (
        <ErrorView onRetry={() => list.refetch()} />
      ) : (
        <FlatList
          testID="admin-customers-list"
          data={list.data}
          keyExtractor={(c) => c.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: bottomChrome + spacing.xl }]}
          ListEmptyComponent={<EmptyState testID="admin-customers-empty" icon="person-outline" title="No customers yet" message="Registered customers will appear here." />}
          renderItem={({ item: c }) => (
            <Card testID={`admin-customer-${c.id}`}>
              <View style={styles.between}>
                <View style={{ flex: 1 }}>
                  <Txt variant="h3">{c.full_name}</Txt>
                  <Txt variant="caption">{c.email}</Txt>
                </View>
                <StatusBadge status={c.account_status} />
              </View>
              <Txt variant="caption">
                Joined {formatIST(c.created_at)} · Last login {formatIST(c.last_login_at)}
              </Txt>
              <View style={styles.actions}>
                <Button testID={`admin-customer-reset-${c.id}`} title="Reset password" small variant="ghost" icon="key-outline" loading={busy === c.id} onPress={() => setConfirmReset(c)} />
                <Button
                  testID={`admin-customer-toggle-${c.id}`}
                  title={c.account_status === "active" ? "Suspend" : "Activate"}
                  small
                  variant={c.account_status === "active" ? "danger" : "success"}
                  onPress={() => toggle(c)}
                />
              </View>
            </Card>
          )}
        />
      )}
      <Sheet visible={!!confirmReset} onClose={() => setConfirmReset(null)} title="Reset password?" testID="customer-reset-confirm-sheet">
        <Txt variant="body">Verify the request came from {confirmReset?.email} before continuing. Their current password will stop working immediately.</Txt>
        <Button testID="customer-reset-confirm-button" title="Generate temporary password" onPress={() => reset(confirmReset)} />
      </Sheet>
      <TempPasswordSheet data={temp} onClose={() => setTemp(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 900, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  actions: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
});
