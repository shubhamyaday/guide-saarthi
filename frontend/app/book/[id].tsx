import React, { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { durationLabel, formatIST, formatPaise, newRequestId, priceLabel, serviceTypeInfo } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Button, Card, Chip, ChipRow, ChipWrap, EmptyState, ErrorView, Field, InfoRow, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function istDates(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.now() + 330 * 60000 + i * 86400000);
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    return { iso, label: i === 0 ? "Today" : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()}` };
  });
}
function istTime(iso: string) {
  return formatIST(iso).split(", ")[1];
}

function Book() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const dates = useMemo(() => istDates(14), []);
  const [date, setDate] = useState(dates[0].iso);
  const [slot, setSlot] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [reqId] = useState(newRequestId());
  const [busy, setBusy] = useState(false);
  const svc = useQuery({ queryKey: ["service", id], queryFn: () => api(`/public/services/${id}`) });
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api("/wallet") });
  const scheduled = svc.data?.service_type === "scheduled";
  const slots = useQuery({ queryKey: ["slots", id, date], queryFn: () => api(`/public/services/${id}/slots?date=${date}`), enabled: scheduled });

  const s = svc.data;
  const amount = s ? Math.round(s.price * 100) : 0;
  const bal = wallet.data?.balance;
  const promoUse = bal ? Math.min(bal.promo, Math.floor((amount * wallet.data.settings.promo_max_usage_percent) / 100)) : 0;
  const enough = bal ? bal.paid + promoUse >= amount : false;

  const confirm = async () => {
    if (scheduled && !slot) return toast("Choose a time slot", "error");
    setBusy(true);
    try {
      const b = await api("/bookings", { method: "POST", body: { service_id: id, slot_start: slot, notes, client_request_id: reqId } });
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      toast(`Booking ${b.ref} confirmed`, "success");
      router.replace(`/booking/${b.id}`);
    } catch (e: any) {
      toast(e.message, "error");
      if (e.status === 409) {
        setSlot(null);
        slots.refetch();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Book service" subtitle={s?.title} />
      {svc.isLoading || wallet.isLoading ? (
        <LoadingView />
      ) : svc.isError ? (
        <ErrorView onRetry={() => svc.refetch()} />
      ) : !["scheduled", "digital", "other"].includes(s.service_type) ? (
        <EmptyState icon="call-outline" title="Live sessions coming soon" message="Per-minute calls and chats open in the next update." />
      ) : (
        <>
          <KeyboardAwareScrollView bottomOffset={120} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: 140 }]}>
            <Card>
              <Txt variant="h2">{s.title}</Txt>
              <Txt variant="caption">{serviceTypeInfo(s.service_type).label} · by {s.expert?.full_name}</Txt>
              <Txt variant="body">{s.description}</Txt>
              {!!durationLabel(s) && <InfoRow icon="hourglass-outline" label="Duration / delivery" value={durationLabel(s)} />}
              {!!s.availability && <InfoRow icon="calendar-outline" label="Availability" value={s.availability} />}
              {!!s.instructions && <InfoRow icon="clipboard-outline" label="Expert instructions" value={s.instructions} />}
              <InfoRow icon="shield-checkmark-outline" label="Cancellation terms" value={wallet.data.settings.cancellation_policy} />
            </Card>
            {scheduled && (
              <Card>
                <Txt variant="h3">Choose a time (IST)</Txt>
                <ChipRow style={{ marginHorizontal: -spacing.lg }}>
                  {dates.map((d) => (
                    <Chip key={d.iso} testID={`book-date-${d.iso}`} label={d.label} selected={date === d.iso} onPress={() => (setDate(d.iso), setSlot(null))} />
                  ))}
                </ChipRow>
                {slots.isLoading ? (
                  <LoadingView />
                ) : (slots.data?.slots ?? []).length === 0 ? (
                  <Txt variant="caption" testID="book-no-slots">{slots.data?.reason ?? "No free slots on this day. Try another date."}</Txt>
                ) : (
                  <ChipWrap>
                    {slots.data.slots.map((t: string) => (
                      <Chip key={t} testID={`book-slot-${t}`} label={istTime(t)} selected={slot === t} onPress={() => setSlot(t)} />
                    ))}
                  </ChipWrap>
                )}
                {slots.data && <Txt variant="caption">Each slot is {slots.data.slot_minutes} minutes.</Txt>}
              </Card>
            )}
            <Card>
              <Field
                testID="book-notes-input"
                label="Notes for the expert (optional)"
                multiline
                placeholder="Share only what you want the expert to know"
                value={notes}
                onChangeText={setNotes}
                maxLength={2000}
              />
              <Txt variant="caption">Your saved birth details are not shared automatically. Add them here only if you choose to.</Txt>
            </Card>
            <Card testID="book-summary">
              <View style={styles.between}><Txt variant="body">Service price</Txt><Txt variant="h3">{priceLabel(s)}</Txt></View>
              <View style={styles.between}><Txt variant="caption">From cashback</Txt><Txt variant="caption">{formatPaise(promoUse)}</Txt></View>
              <View style={styles.between}><Txt variant="caption">From paid credit</Txt><Txt variant="caption">{formatPaise(Math.max(0, amount - promoUse))}</Txt></View>
              <View style={styles.between}><Txt variant="caption">Wallet balance</Txt><Txt variant="caption" testID="book-wallet-balance">{formatPaise(bal.total)}</Txt></View>
              {!enough && <Txt variant="caption" color={colors.error} testID="book-insufficient">Insufficient balance. Top up your wallet to continue.</Txt>}
            </Card>
          </KeyboardAwareScrollView>
          <KeyboardStickyView>
            <View style={[styles.sticky, { paddingBottom: insets.bottom + spacing.md }]}>
              {enough ? (
                <Button testID="book-confirm-button" title={`Confirm & pay ${formatPaise(amount)} from wallet`} loading={busy} disabled={scheduled && !slot} onPress={confirm} />
              ) : (
                <Button testID="book-topup-button" title="Top up wallet" onPress={() => router.push("/wallet")} />
              )}
            </View>
          </KeyboardStickyView>
        </>
      )}
    </View>
  );
}

export default function Page() {
  return (
    <Guard roles={["customer"]}>
      <Book />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sticky: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: colors.scrim, borderTopWidth: 1, borderTopColor: "rgba(217,164,65,0.3)" },
});
