import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { PO_STATUS } from "@/src/components/ops";
import { Badge, Button, Card, Field, InfoRow, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

const NEXT: Record<string, string[]> = {
  requested: ["under_review", "approved", "on_hold", "rejected"],
  under_review: ["approved", "on_hold", "rejected"],
  on_hold: ["under_review", "approved", "rejected"],
  approved: ["processing", "rejected"],
  processing: ["paid", "failed"],
};

export default function PayoutDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-payout", id], queryFn: () => api(`/admin/payouts/${id}`) });
  const [reason, setReason] = useState("");
  const [ref, setRef] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const p = q.data;

  const act = async (status: string) => {
    setBusy(status);
    try {
      await api(`/admin/payouts/${id}/action`, { method: "POST", body: { status, reason, transfer_ref: ref, paid_on: paidOn, amount: amount ? Math.round(+amount * 100) : null } });
      setReason("");
      q.refetch();
      toast(`Marked ${PO_STATUS[status].label}`, "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title={p?.ref ?? "Payout"} subtitle={p?.expert_email} />
      {!p ? <LoadingView /> : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Badge label={PO_STATUS[p.status]?.label ?? p.status} tone={PO_STATUS[p.status]?.tone ?? "neutral"} testID="admin-payout-status" />
            <InfoRow icon="cash-outline" label="Reserved payout amount" value={formatPaise(p.amount)} />
            <InfoRow icon="calculator-outline" label="Sum of reserved earnings (reconciliation)" value={`${formatPaise(p.earnings_total)} ${p.earnings_total === p.amount ? "✓ matches" : "✗ mismatch"}`} />
            <InfoRow icon="time-outline" label="Requested" value={`${formatIST(p.created_at)} · asked ${formatPaise(p.requested_amount)}`} />
            <InfoRow icon="card-outline" label="Payout details (confidential — access logged)" value={p.account_details.method === "bank"
              ? `${p.account_details.holder_name} · A/c ${p.account_details.account_number} · IFSC ${p.account_details.ifsc}` : `${p.account_details.holder_name} · UPI ${p.account_details.upi_id}`} />
            {p.settlement && <InfoRow icon="checkmark-done-outline" label="Settlement" value={`${formatPaise(p.settlement.amount)} on ${p.settlement.paid_on} · ref ${p.settlement.transfer_ref} · by ${p.settlement.recorded_by}`} />}
          </Card>

          {NEXT[p.status] && (
            <Card testID="admin-payout-actions">
              <Field testID="admin-payout-reason" label="Reason / note (required for hold, reject, failed; shown to expert)" value={reason} onChangeText={setReason} />
              {p.status === "processing" && (
                <>
                  <Field testID="admin-payout-ref" label="Transfer reference (UTR / UPI ref)" value={ref} onChangeText={setRef} />
                  <Field testID="admin-payout-amount" label={`Amount transferred (₹) — must equal ${formatPaise(p.amount)}`} keyboardType="decimal-pad" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ""))} />
                  <Field testID="admin-payout-date" label="Payment date (IST, YYYY-MM-DD)" value={paidOn} onChangeText={setPaidOn} />
                </>
              )}
              {NEXT[p.status].map((s) => (
                <Button key={s} testID={`admin-payout-to-${s}`} title={`Mark ${PO_STATUS[s].label}`} small loading={busy === s}
                  variant={s === "paid" ? "success" : ["rejected", "failed"].includes(s) ? "danger" : s === "on_hold" ? "ghost" : "primary"}
                  disabled={s === "paid" ? !(ref.length >= 4 && amount && paidOn.length === 10) : ["rejected", "failed", "on_hold"].includes(s) && reason.length < 5}
                  onPress={() => act(s)} />
              ))}
            </Card>
          )}

          <Card>
            <Txt variant="h3">Earnings in this payout ({p.earnings.length})</Txt>
            {p.earnings.map((e: any) => (
              <View key={e.id} style={styles.line}>
                <Txt variant="caption" style={{ flex: 1 }}>{e.booking_ref ?? e.id.slice(0, 8)} · {e.service_title} · gross {formatPaise(e.gross)} · {e.commission?.rate ?? 0}% comm.</Txt>
                <Txt variant="caption" color={colors.onSurface}>{formatPaise(e.net)}</Txt>
              </View>
            ))}
          </Card>
          <Card>
            <Txt variant="h3">Status history</Txt>
            {p.history.map((h: any, i: number) => <Txt key={i} variant="caption">{formatIST(h.at)} · {PO_STATUS[h.status]?.label ?? h.status} by {h.by}{h.reason ? ` — ${h.reason}` : ""}</Txt>)}
          </Card>
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  line: { flexDirection: "row", gap: spacing.sm },
});
