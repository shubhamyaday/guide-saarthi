import React, { useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise, newRequestId } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Badge, Button, Card, Chip, ChipWrap, Field, LoadingView, ScreenHeader, Sheet, Txt } from "@/src/components/ui";
import { PO_STATUS, Stat } from "@/src/components/ops";

function Payouts() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["expert-payouts"], queryFn: () => api("/expert/payouts") });
  const [acct, setAcct] = useState<any>(null);
  const [req, setReq] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const open = d?.payouts.some((p: any) => ["requested", "under_review", "on_hold", "approved", "processing"].includes(p.status));

  const saveAcct = async () => {
    setBusy(true);
    try {
      await api("/expert/payout-account", { method: "PUT", body: acct });
      setAcct(null);
      q.refetch();
      toast("Payout details saved", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const request = async () => {
    setBusy(true);
    try {
      const amt = Math.round(parseFloat(req || "0") * 100);
      await api("/expert/payouts", { method: "POST", body: { amount: amt > 0 ? amt : null, client_request_id: newRequestId() } });
      setReq(null);
      q.refetch();
      toast("Payout requested", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Payouts" subtitle="Weekly manual settlements" />
      {!d ? <LoadingView /> : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.link} />}>
          <Card testID="payout-summary">
            <View style={styles.grid}>
              <Stat testID="po-net" label="Total net earnings" value={d.summary.net} />
              <Stat testID="po-pending" label="Pending earnings" value={d.summary.pending} />
              <Stat testID="po-available" label="Available balance" value={d.summary.available} />
              <Stat testID="po-requested" label="Requested" value={d.summary.requested} />
              <Stat testID="po-processing" label="Processing" value={d.summary.processing} />
              <Stat testID="po-paid" label="Paid out" value={d.summary.paid_out} />
            </View>
            <Txt variant="caption">{d.settings.schedule_note} Minimum payout {formatPaise(d.settings.min_payout)}. Earnings are held {d.settings.hold_days} day(s) after completion.</Txt>
            <Txt variant="caption">{d.disclaimer}</Txt>
            <Button testID="payout-request-button" title="Request payout" icon="cash-outline" disabled={open || d.summary.available < d.settings.min_payout || !d.account?.method}
              onPress={() => setReq((d.summary.available / 100).toFixed(2))} />
            {open && <Txt variant="caption">You have a payout in progress.</Txt>}
          </Card>

          <Card testID="payout-account-card">
            <Txt variant="h3">Payout details</Txt>
            {d.account?.method ? <Txt variant="body" testID="payout-account-masked">{d.account.holder_name} · {d.account.masked}</Txt> : <Txt variant="caption">Add bank or UPI details to request payouts.</Txt>}
            <Txt variant="caption">Stored encrypted. Only authorised Saarthi finance staff can view full details.</Txt>
            <Button testID="payout-account-edit" title={d.account?.method ? "Update details" : "Add details"} small variant="ghost"
              onPress={() => setAcct({ method: "bank", holder_name: d.account?.holder_name ?? "", account_number: "", ifsc: "", upi_id: "" })} />
          </Card>

          {acct && (
            <Card testID="payout-account-form">
              <ChipWrap>{["bank", "upi"].map((m) => <Chip key={m} testID={`payout-method-${m}`} label={m === "bank" ? "Bank transfer" : "UPI"} selected={acct.method === m} onPress={() => setAcct({ ...acct, method: m })} />)}</ChipWrap>
              <Field testID="payout-holder" label="Account holder name" value={acct.holder_name} onChangeText={(t) => setAcct({ ...acct, holder_name: t })} />
              {acct.method === "bank" ? (
                <>
                  <Field testID="payout-account-number" label="Account number" keyboardType="number-pad" value={acct.account_number} onChangeText={(t) => setAcct({ ...acct, account_number: t.replace(/\D/g, "") })} />
                  <Field testID="payout-ifsc" label="IFSC" autoCapitalize="characters" maxLength={11} value={acct.ifsc} onChangeText={(t) => setAcct({ ...acct, ifsc: t.toUpperCase() })} />
                </>
              ) : (
                <Field testID="payout-upi" label="UPI ID" autoCapitalize="none" value={acct.upi_id} onChangeText={(t) => setAcct({ ...acct, upi_id: t.trim() })} />
              )}
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Button testID="payout-account-save" title="Save" small loading={busy} style={{ flex: 1 }} onPress={saveAcct} />
                <Button testID="payout-account-cancel" title="Cancel" small variant="ghost" style={{ flex: 1 }} onPress={() => setAcct(null)} />
              </View>
            </Card>
          )}

          <Txt variant="h2">Payout history</Txt>
          {d.payouts.length === 0 && <Txt variant="caption">No payout requests yet.</Txt>}
          {d.payouts.map((p: any) => (
            <Card key={p.id} testID={`payout-${p.id}`}>
              <View style={styles.between}>
                <Txt variant="h3">{p.ref} · {formatPaise(p.amount)}</Txt>
                <Badge label={PO_STATUS[p.status]?.label ?? p.status} tone={PO_STATUS[p.status]?.tone ?? "neutral"} testID={`payout-status-${p.id}`} />
              </View>
              <Txt variant="caption">Requested {formatIST(p.created_at)} · {formatPaise(p.requested_amount)} asked · {p.earning_ids.length} transaction(s) · {p.account_masked}</Txt>
              {p.approved_amount != null && <Txt variant="caption">Approved amount {formatPaise(p.approved_amount)}</Txt>}
              {p.settlement && <Txt variant="caption" testID={`payout-settlement-${p.id}`}>Paid {formatPaise(p.settlement.amount)} on {p.settlement.paid_on} · Transfer ref {p.settlement.transfer_ref}</Txt>}
              {p.history.filter((h: any) => h.reason).map((h: any, i: number) => <Txt key={i} variant="caption" color={colors.error}>{PO_STATUS[h.status]?.label ?? h.status}: {h.reason}</Txt>)}
              {p.history.map((h: any, i: number) => <Txt key={`h${i}`} variant="caption">{formatIST(h.at)} · {PO_STATUS[h.status]?.label ?? h.status.replace("_", " ")}</Txt>)}
            </Card>
          ))}

          {d.notifications.length > 0 && (
            <Card testID="payout-notifications">
              <Txt variant="h3">Updates</Txt>
              {d.notifications.slice(0, 10).map((n: any) => <Txt key={n.id} variant="caption">{formatIST(n.created_at)} · {n.title}{n.body ? ` — ${n.body}` : ""}</Txt>)}
            </Card>
          )}
        </KeyboardAwareScrollView>
      )}
      <Sheet visible={req !== null} onClose={() => setReq(null)} title="Request payout" testID="payout-request-sheet">
        <Field testID="payout-amount" label="Amount (₹)" keyboardType="decimal-pad" value={req ?? ""} onChangeText={(t) => setReq(t.replace(/[^\d.]/g, ""))}
          hint={d ? `Up to ${formatPaise(d.summary.available)}. Whole transactions are reserved so the same earnings can never be paid twice.` : undefined} />
        <Button testID="payout-request-confirm" title="Submit request" loading={busy} onPress={request} />
      </Sheet>
    </View>
  );
}

export default function Page() {
  return <Guard roles={["expert"]}><Payouts /></Guard>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
});
