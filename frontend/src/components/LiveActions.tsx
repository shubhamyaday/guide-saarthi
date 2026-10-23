import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { api } from "@/src/api";
import { formatPaise, newRequestId } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Button, Sheet, Txt } from "@/src/components/ui";

// Call Now / Chat Now with a server quote and explicit billing confirmation.
// With `pkg` it starts a fixed-price consultation package (service) instead of per-minute billing.
export function LiveActions({ expert, pkg }: { expert: any; pkg?: { id: string; kind: "voice" | "chat"; title: string } }) {
  const router = useRouter();
  const toast = useToast();
  const [kind, setKind] = useState<"voice" | "chat" | null>(null);
  const [quote, setQuote] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState("");

  const open = async (k: "voice" | "chat") => {
    try {
      setQuote(await api(`/sessions/quote?expert_id=${expert.id}&kind=${k}${pkg ? `&service_id=${pkg.id}` : ""}`));
      setReqId(newRequestId());
      setKind(k);
    } catch (e: any) {
      toast(e.message, "error");
    }
  };
  const start = async () => {
    setBusy(true);
    try {
      const s = await api("/sessions", { method: "POST", body: { expert_id: expert.id, kind, service_id: pkg?.id ?? null, client_request_id: reqId } });
      setKind(null);
      router.push(`/session/${s.id}`);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };
  const r = quote?.rules;
  return (
    <View style={styles.row}>
      {pkg ? (
        <Button testID="package-start" title={pkg.kind === "voice" ? "Start call now" : "Start chat now"} icon={pkg.kind === "voice" ? "call" : "chatbubble-ellipses"} disabled={!expert.available_now} onPress={() => open(pkg.kind)} style={{ flex: 1 }} />
      ) : (
        <>
          {expert.call_rate !== null && <Button testID="expert-call-now" title={`Call ${formatPaise(Math.round(expert.call_rate * 100))}/min`} small icon="call" disabled={!expert.available_now} onPress={() => open("voice")} style={{ flex: 1 }} />}
          {expert.chat_rate !== null && <Button testID="expert-chat-now" title={`Chat ${formatPaise(Math.round(expert.chat_rate * 100))}/min`} small variant="secondary" icon="chatbubble-ellipses" disabled={!expert.available_now} onPress={() => open("chat")} style={{ flex: 1 }} />}
        </>
      )}
      <Sheet visible={!!kind} onClose={() => setKind(null)} title={kind === "voice" ? "Start a paid call" : "Start a paid chat"} testID="live-confirm-sheet">
        {quote && (
          <>
            {quote.package ? (
              <>
                <Txt variant="h3" testID="live-rate">{formatPaise(quote.price)} · {quote.service_title}</Txt>
                <Txt variant="body" testID="live-balance">Available balance: {formatPaise(quote.available)}</Txt>
                <Txt variant="caption">
                  Fixed price for {quote.package.duration_minutes ? `up to ${quote.package.duration_minutes} minutes` : "an unlimited-duration session"}. You're charged once, only after {kind === "voice" ? "both of you are connected" : "the expert accepts"}. Ringing, declined and unanswered requests are free.
                </Txt>
              </>
            ) : (
              <>
                <Txt variant="h3" testID="live-rate">{formatPaise(quote.rate)}/min · {quote.service_title}</Txt>
                <Txt variant="body" testID="live-balance">Available balance: {formatPaise(quote.available)} (about {quote.max_minutes} min)</Txt>
                <Txt variant="caption">
                  Billing starts only when {kind === "voice" ? "both of you are connected" : "the expert accepts"}. Ringing, declined and unanswered requests are free. Time is billed in {r.billing_increment_seconds}-second steps, partial steps rounded {r.rounding}. The session ends automatically when your balance runs out. Minimum to start: {formatPaise(quote.min_required)} ({r.min_start_minutes} min).
                </Txt>
              </>
            )}
            {!quote.expert_available && <Txt variant="caption" color={colors.error}>Expert is not available right now.</Txt>}
            {quote.can_start ? (
              <Button testID="live-confirm-start" title="Confirm & request" loading={busy} disabled={!quote.expert_available} onPress={start} />
            ) : (
              <Button testID="live-recharge" title="Recharge wallet to continue" onPress={() => (setKind(null), router.push("/wallet"))} />
            )}
          </>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: "row", gap: spacing.sm, flex: 1 } });
