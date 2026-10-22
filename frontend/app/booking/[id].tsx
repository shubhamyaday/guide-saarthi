import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { BOOKING_STATUS, formatIST, formatPaise, PAYMENT_STATUS, serviceTypeInfo } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { LedgerRow } from "@/src/components/finance";
import { Badge, Button, Card, ErrorView, Field, InfoRow, LoadingView, ScreenHeader, Sheet, ToggleRow, Txt } from "@/src/components/ui";

const EARN_LABEL: Record<string, string> = {
  awaiting_completion: "Preliminary — awaiting service completion",
  preliminary: "Preliminary — not yet available for payout",
  reversed: "Reversed (refunded to customer)",
};

function BookingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["booking", id], queryFn: () => api(`/bookings/${id}`) });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [resolve, setResolve] = useState<"refund" | "deny" | null>(null);
  const [amount, setAmount] = useState("");
  const [cancelBooking, setCancelBooking] = useState(true);
  const b = q.data;
  const role = user?.role;

  const after = () => {
    q.refetch();
    queryClient.invalidateQueries({ queryKey: ["bookings"] });
    queryClient.invalidateQueries({ queryKey: ["wallet"] });
  };

  const act = async (action: string) => {
    setConfirm(null);
    setBusy(action);
    try {
      await api(`/bookings/${id}/action`, { method: "POST", body: { action, note: note.trim() } });
      setNote("");
      toast("Booking updated", "success");
      after();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const doResolve = async () => {
    if (note.trim().length < 3) return toast("Add a note for the record", "error");
    const paise = amount ? Math.round(Number(amount) * 100) : undefined;
    if (amount && (!paise || paise <= 0)) return toast("Enter a valid amount", "error");
    setBusy("resolve");
    try {
      await api(`/admin/bookings/${id}/resolve`, { method: "POST", body: { decision: resolve, amount: paise, cancel_booking: cancelBooking, note: note.trim() } });
      setResolve(null);
      setNote("");
      setAmount("");
      toast("Resolution recorded", "success");
      after();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const actions: { key: string; title: string; variant: any }[] = [];
  if (b && role === "customer") {
    if (b.status === "confirmed") actions.push({ key: "cancel", title: "Cancel & refund to wallet", variant: "danger" });
    if (["accepted", "in_progress"].includes(b.status)) actions.push({ key: "request_cancellation", title: "Request cancellation", variant: "danger" });
  }
  if (b && role === "expert") {
    if (b.status === "confirmed") actions.push({ key: "accept", title: "Accept", variant: "success" }, { key: "reject", title: "Reject & refund", variant: "danger" });
    if (b.status === "accepted") actions.push({ key: "start", title: "Mark in progress", variant: "secondary" });
    if (["accepted", "in_progress"].includes(b.status)) actions.push({ key: "complete", title: "Mark completed", variant: "primary" });
  }
  const refundable = b ? b.amount - (b.refunded_amount || 0) : 0;
  const st = b ? BOOKING_STATUS[b.status] ?? { label: b.status, tone: "neutral" } : null;

  return (
    <View style={styles.root}>
      <ScreenHeader title={b ? `Booking ${b.ref}` : "Booking"} subtitle={b?.service?.title} />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card testID="booking-summary">
            <View style={styles.between}>
              <Badge label={st!.label} tone={st!.tone as any} testID="booking-detail-status" />
              <Badge label={PAYMENT_STATUS[b.payment_status] ?? b.payment_status} tone={b.payment_status === "paid" ? "success" : "neutral"} testID="booking-detail-payment" />
            </View>
            <Txt variant="h2">{b.service.title}</Txt>
            <InfoRow icon="receipt-outline" label="Booking reference" value={b.ref} />
            <InfoRow icon="sparkles-outline" label="Service type" value={serviceTypeInfo(b.service.service_type).label} />
            <InfoRow icon="person-outline" label={role === "customer" ? "Expert" : "Customer"} value={role === "customer" ? b.expert_name : `${b.customer_name}${b.customer_email ? ` (${b.customer_email})` : ""}`} />
            {role === "admin" && <InfoRow icon="person-outline" label="Expert" value={b.expert_name} />}
            {b.slot_start && <InfoRow icon="calendar-outline" label="Session time" value={`${formatIST(b.slot_start)} – ${formatIST(b.slot_end).split(", ")[1]}`} />}
            {!!b.service.delivery_time && <InfoRow icon="hourglass-outline" label="Delivery" value={b.service.delivery_time} />}
            <InfoRow icon="time-outline" label="Booked at" value={formatIST(b.created_at)} />
            {!!b.notes && <InfoRow icon="chatbox-ellipses-outline" label="Customer notes" value={b.notes} />}
            {role === "expert" && !!b.service.instructions && <InfoRow icon="clipboard-outline" label="Your instructions" value={b.service.instructions} />}
          </Card>

          <Card testID="booking-payment">
            <Txt variant="h3">Payment</Txt>
            <View style={styles.between}><Txt variant="body">Amount</Txt><Txt variant="h3">{formatPaise(b.amount)}</Txt></View>
            {b.debit && role !== "expert" && (
              <>
                <View style={styles.between}><Txt variant="caption">Paid from cashback</Txt><Txt variant="caption">{formatPaise(b.debit.promo)}</Txt></View>
                <View style={styles.between}><Txt variant="caption">Paid from paid credit</Txt><Txt variant="caption">{formatPaise(b.debit.paid)}</Txt></View>
              </>
            )}
            {(b.refunds ?? []).map((r: any) => (
              <Txt key={r.id} variant="caption" color={colors.success}>
                Refund {r.id}: {formatPaise(r.amount)} to wallet · {formatIST(r.at)} · {r.note}
              </Txt>
            ))}
            <Txt variant="caption">{b.cancellation_policy}</Txt>
          </Card>

          {b.earning && (
            <Card testID="booking-earning">
              <Txt variant="h3">Earnings record</Txt>
              <View style={styles.between}><Txt variant="body">Service amount</Txt><Txt variant="body">{formatPaise(b.earning.gross)}</Txt></View>
              {b.earning.deductions.map((d: any, i: number) => (
                <View key={i} style={styles.between}><Txt variant="caption">{d.type === "customer_refund" ? "Customer refund" : d.type}</Txt><Txt variant="caption">−{formatPaise(d.amount)}</Txt></View>
              ))}
              <View style={styles.between}><Txt variant="h3">Preliminary earnings</Txt><Txt variant="h3" color={colors.brandPrimary}>{formatPaise(b.earning.net)}</Txt></View>
              <Txt variant="caption">{EARN_LABEL[b.earning.status] ?? b.earning.status} · Payout: not paid. Commission & payouts arrive in a later phase.</Txt>
            </Card>
          )}

          {(b.ledger ?? []).length > 0 && (
            <Card style={{ paddingVertical: 0 }}>
              <Txt variant="h3" style={{ paddingTop: spacing.lg }}>Wallet transactions</Txt>
              {b.ledger.map((e: any) => <LedgerRow key={e.id} e={e} />)}
            </Card>
          )}

          <Card>
            <Txt variant="h3">Timeline</Txt>
            {(b.timeline ?? []).map((t: any, i: number) => (
              <Txt key={i} variant="caption">
                {formatIST(t.at)} · {BOOKING_STATUS[t.status]?.label ?? t.status} · {t.by}
                {t.note ? ` — ${t.note}` : ""}
              </Txt>
            ))}
          </Card>

          {actions.length > 0 && (
            <Card>
              <Field testID="booking-action-note" label="Note (optional)" value={note} onChangeText={setNote} maxLength={500} />
              <View style={styles.actions}>
                {actions.map((a) => (
                  <Button key={a.key} testID={`booking-action-${a.key}`} title={a.title} small variant={a.variant} loading={busy === a.key} onPress={() => setConfirm(a.key)} />
                ))}
              </View>
            </Card>
          )}

          {role === "admin" && (
            <Card testID="admin-booking-resolve">
              <Txt variant="h3">Admin review</Txt>
              <Txt variant="caption">Refundable: {formatPaise(refundable)}</Txt>
              <View style={styles.actions}>
                {refundable > 0 && ["paid", "partially_refunded"].includes(b.payment_status) && (
                  <Button testID="admin-booking-refund" title="Refund to wallet" small variant="danger" onPress={() => setResolve("refund")} />
                )}
                {b.status === "cancellation_requested" && <Button testID="admin-booking-deny" title="Decline cancellation" small variant="ghost" onPress={() => setResolve("deny")} />}
              </View>
            </Card>
          )}
        </KeyboardAwareScrollView>
      )}
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title="Confirm action" testID="booking-confirm-sheet">
        <Txt variant="body">{actions.find((a) => a.key === confirm)?.title}?</Txt>
        <Button testID="booking-confirm-action" title="Confirm" onPress={() => act(confirm!)} />
      </Sheet>
      <Sheet visible={!!resolve} onClose={() => setResolve(null)} title={resolve === "refund" ? "Refund to wallet" : "Decline cancellation"} testID="admin-resolve-sheet">
        {resolve === "refund" && (
          <>
            <Field testID="admin-refund-amount" label={`Amount in ₹ (blank = full ${formatPaise(refundable)})`} keyboardType="decimal-pad" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ""))} />
            <ToggleRow testID="admin-refund-cancel-toggle" label="Also cancel the booking" value={cancelBooking} onChange={setCancelBooking} />
          </>
        )}
        <Field testID="admin-resolve-note" label="Note (recorded)" value={note} onChangeText={setNote} maxLength={500} />
        <Button testID="admin-resolve-confirm" title="Confirm" loading={busy === "resolve"} onPress={doResolve} />
      </Sheet>
    </View>
  );
}

export default function Page() {
  return (
    <Guard>
      <BookingDetail />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
