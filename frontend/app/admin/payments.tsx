import React, { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise, PAYMENT_STATUS } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Breakdown, PaymentRow } from "@/src/components/finance";
import { Button, Chip, ChipRow, EmptyState, ErrorView, Field, InfoRow, LoadingView, ScreenHeader, Sheet, Txt } from "@/src/components/ui";

const ST = ["", "paid", "pending", "created", "failed", "cancelled", "refunded"];

export default function AdminPayments() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const [sel, setSel] = useState<any>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["admin-payments", status, text], queryFn: () => api<any[]>(`/admin/payments?status=${status}&q=${encodeURIComponent(text.trim())}`) });

  const refund = async () => {
    setBusy(true);
    try {
      await api(`/admin/payments/${sel.id}/refund`, { method: "POST", body: { reason: reason.trim() } });
      toast("Refund issued via Razorpay and wallet reversed", "success");
      setSel(null);
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Payments" subtitle="Razorpay top-ups" />
      <View style={styles.header}>
        <View style={styles.pad}>
          <Field testID="payments-search-input" placeholder="Search ref, email, Razorpay order/payment ID" value={text} onChangeText={setText} autoCapitalize="none" />
        </View>
        <ChipRow>
          {ST.map((s) => <Chip key={s || "all"} testID={`payments-filter-${s || "all"}`} label={s ? PAYMENT_STATUS[s] : "All"} selected={status === s} onPress={() => setStatus(s)} />)}
        </ChipRow>
      </View>
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          data={q.data}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ListEmptyComponent={<EmptyState icon="card-outline" title="No payments" />}
          renderItem={({ item }) => <PaymentRow p={item} showUser onPress={() => (setReason(""), setSel(item))} />}
        />
      )}
      <Sheet visible={!!sel} onClose={() => setSel(null)} title={sel?.ref ?? ""} testID="admin-payment-sheet">
        {sel && (
          <>
            <InfoRow icon="person-outline" label="Customer" value={sel.user_email} />
            <InfoRow icon="document-outline" label="Razorpay order / payment" value={`${sel.razorpay_order_id} / ${sel.razorpay_payment_id ?? "—"}`} />
            <InfoRow icon="time-outline" label="Created / paid" value={`${formatIST(sel.created_at)} / ${formatIST(sel.paid_at)}`} />
            <Breakdown q={sel.quote} />
            {(sel.refunds ?? []).map((r: any) => <Txt key={r.razorpay_refund_id} variant="caption">Refunded {formatPaise(r.amount)} · {r.razorpay_refund_id} · {formatIST(r.at)}</Txt>)}
            {sel.status === "paid" && (
              <>
                <Field testID="admin-payment-refund-reason" label="Refund reason (refunds real money via Razorpay)" value={reason} onChangeText={setReason} />
                <Button testID="admin-payment-refund-button" title="Refund top-up" variant="danger" disabled={reason.trim().length < 5} loading={busy} onPress={refund} />
              </>
            )}
          </>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { borderBottomWidth: 1, borderBottomColor: colors.divider, paddingTop: spacing.md },
  pad: { paddingHorizontal: spacing.lg },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
});
