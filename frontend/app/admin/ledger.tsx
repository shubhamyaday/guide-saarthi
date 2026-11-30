import React, { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatPaise, newRequestId } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { LedgerRow } from "@/src/components/finance";
import { Button, Card, Chip, ChipWrap, EmptyState, ErrorView, Field, LoadingView, ScreenHeader, Sheet, Txt } from "@/src/components/ui";

export default function AdminLedger() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const q = useQuery({ queryKey: ["admin-ledger", query], queryFn: () => api(`/admin/ledger?q=${encodeURIComponent(query)}`) });
  const [adj, setAdj] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api("/admin/wallet/adjust", {
        method: "POST",
        body: { email: adj.email.trim(), direction: adj.direction, fund: adj.fund, amount: Math.round(Number(adj.amount) * 100), reason: adj.reason.trim(), client_request_id: adj.req, expiry_days: adj.expiry ? Number(adj.expiry) : null },
      });
      toast(r.duplicate ? "Already recorded" : "Adjustment recorded", "success");
      setAdj(null);
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Wallet ledger" right={<Button testID="ledger-adjust-button" title="Adjust" small icon="create-outline" onPress={() => setAdj({ email: query.includes("@") ? query : "", direction: "credit", fund: "paid", amount: "", reason: "", expiry: "", req: newRequestId() })} />} />
      <View style={styles.search}>
        <View style={{ flex: 1 }}>
          <Field testID="ledger-search-input" placeholder="Customer email, TXN id, booking/payment ref" value={text} onChangeText={setText} autoCapitalize="none" onSubmitEditing={() => setQuery(text.trim())} returnKeyType="search" />
        </View>
        <Button testID="ledger-search-button" title="Search" small variant="secondary" onPress={() => setQuery(text.trim())} />
      </View>
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          data={q.data.entries}
          keyExtractor={(e: any) => e.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ListHeaderComponent={
            q.data.wallet ? (
              <Card testID="ledger-wallet-balance">
                <Txt variant="h3">{q.data.wallet.email}</Txt>
                <Txt variant="body">Derived balance {formatPaise(q.data.wallet.total)} · Paid {formatPaise(q.data.wallet.paid)} · Cashback {formatPaise(q.data.wallet.promo)}</Txt>
              </Card>
            ) : undefined
          }
          ListEmptyComponent={<EmptyState icon="list-outline" title="No ledger entries" />}
          renderItem={({ item }) => <LedgerRow e={item} showUser />}
        />
      )}
      <Sheet visible={!!adj} onClose={() => setAdj(null)} title="Wallet adjustment" testID="ledger-adjust-sheet">
        {adj && (
          <>
            <Field testID="adjust-email-input" label="Customer email" autoCapitalize="none" value={adj.email} onChangeText={(v) => setAdj({ ...adj, email: v })} />
            <ChipWrap>
              {["credit", "debit"].map((d) => <Chip key={d} testID={`adjust-dir-${d}`} label={d === "credit" ? "Credit" : "Debit"} selected={adj.direction === d} onPress={() => setAdj({ ...adj, direction: d })} />)}
              {["paid", "promo"].map((d) => <Chip key={d} testID={`adjust-fund-${d}`} label={d === "paid" ? "Paid credit" : "Cashback"} selected={adj.fund === d} onPress={() => setAdj({ ...adj, fund: d })} />)}
            </ChipWrap>
            <Field testID="adjust-amount-input" label="Amount (₹)" keyboardType="decimal-pad" value={adj.amount} onChangeText={(v) => setAdj({ ...adj, amount: v.replace(/[^\d.]/g, "") })} />
            {adj.direction === "credit" && adj.fund === "promo" && <Field testID="adjust-expiry-input" label="Cashback expiry (days, optional)" keyboardType="number-pad" value={adj.expiry} onChangeText={(v) => setAdj({ ...adj, expiry: v.replace(/\D/g, "") })} />}
            <Field testID="adjust-reason-input" label="Reason (recorded & audited)" value={adj.reason} onChangeText={(v) => setAdj({ ...adj, reason: v })} />
            <Button testID="adjust-submit-button" title="Record adjustment" loading={busy} disabled={!adj.email || !Number(adj.amount) || adj.reason.trim().length < 5} onPress={submit} />
          </>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.divider },
  list: { paddingHorizontal: spacing.lg, gap: spacing.sm, maxWidth: 800, width: "100%", alignSelf: "center" },
});
