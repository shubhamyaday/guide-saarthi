import React, { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api, BACKEND_URL } from "@/src/api";
import { useAuth } from "@/src/auth";
import { formatIST, formatPaise, PAYMENT_STATUS } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Breakdown } from "@/src/components/finance";
import { Button, Card, InfoRow, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

function Checkout() {
  const { id, url } = useLocalSearchParams<{ id: string; url?: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [showPay, setShowPay] = useState(!!url);
  const opened = useRef(false);
  const q = useQuery({
    queryKey: ["payment", id],
    queryFn: () => api(`/wallet/orders/${id}`),
    refetchInterval: (query) => (["paid", "refunded"].includes(query.state.data?.status) ? false : 3000),
  });
  const p = q.data;
  const done = p?.status === "paid";

  useEffect(() => {
    if (done) {
      setShowPay(false);
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      queryClient.invalidateQueries({ queryKey: ["wallet-packs"] });
      queryClient.invalidateQueries({ queryKey: ["expert-promotions"] });
    }
  }, [done]);

  useEffect(() => {
    if (Platform.OS === "web" && url && !opened.current) {
      opened.current = true;
      window.open(`${BACKEND_URL}${url}`, "_blank");
    }
  }, [url]);

  if (showPay && url && Platform.OS !== "web" && !done) {
    return (
      <View style={styles.root}>
        <ScreenHeader title="Secure payment" subtitle="Powered by Razorpay" />
        <WebView
          testID="checkout-webview"
          source={{ uri: `${BACKEND_URL}${url}` }}
          style={{ flex: 1, backgroundColor: colors.surface }}
          onMessage={(ev) => {
            const m = JSON.parse(ev.nativeEvent.data || "{}");
            if (["paid", "pending", "cancelled"].includes(m.type)) {
              setShowPay(false);
              q.refetch();
            }
          }}
        />
        <View style={{ paddingBottom: insets.bottom + spacing.sm, padding: spacing.md }}>
          <Button testID="checkout-close-webview" title="Back to payment status" variant="ghost" small onPress={() => (setShowPay(false), q.refetch())} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScreenHeader title={done ? "Receipt" : "Payment status"} />
      {q.isLoading || !p ? (
        <LoadingView />
      ) : (
        <View style={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card testID="payment-status-card" style={{ alignItems: "center" }}>
            <Ionicons
              name={done ? "checkmark-circle" : p.status === "failed" || p.status === "cancelled" ? "close-circle" : "time"}
              size={56}
              color={done ? colors.success : p.status === "failed" || p.status === "cancelled" ? colors.error : colors.brandPrimary}
            />
            <Txt variant="title" testID="payment-status-label">{PAYMENT_STATUS[p.status] ?? p.status}</Txt>
            <Txt variant="body" style={{ textAlign: "center" }}>
              {done
                ? "Payment verified and processed."
                : p.status === "failed"
                  ? `Payment failed${p.failure_reason ? `: ${p.failure_reason}` : ""}. No money was added; if you were charged, it will be confirmed or reversed automatically.`
                  : p.status === "cancelled"
                    ? "Payment was cancelled. You can try again."
                    : Platform.OS === "web"
                      ? "Complete the payment in the Razorpay window. This page updates automatically."
                      : "Waiting for confirmation from Razorpay. This updates automatically."}
            </Txt>
          </Card>
          <Card>
            <InfoRow icon="receipt-outline" label="Payment reference" value={p.ref} />
            <InfoRow icon="pricetag-outline" label={p.purpose === "promotion" ? "Promotion" : p.purpose === "plan" ? "Plan" : "Pack"} value={p.pack_name} />
            {!!p.razorpay_payment_id && <InfoRow icon="card-outline" label="Razorpay payment ID" value={p.razorpay_payment_id} />}
            <InfoRow icon="document-outline" label="Razorpay order ID" value={p.razorpay_order_id} />
            <InfoRow icon="time-outline" label={done ? "Paid at" : "Created at"} value={formatIST(done ? p.paid_at : p.created_at)} />
            <Breakdown q={p.quote} />
            {done && p.cashback_note ? <Txt variant="caption" color={colors.error}>{p.cashback_note}</Txt> : null}
            {done && !p.purpose && <Txt variant="caption">Credited: {formatPaise(p.quote.credit_amount)} paid credit{p.cashback_granted ? ` + ${formatPaise(p.quote.cashback_amount)} cashback` : ""}</Txt>}
          </Card>
          {!done && url && p.status !== "failed" && p.status !== "cancelled" && (
            <Button
              testID="checkout-open-payment"
              title="Open payment"
              onPress={() => (Platform.OS === "web" ? window.open(`${BACKEND_URL}${url}`, "_blank") : setShowPay(true))}
            />
          )}
          {(p.status === "failed" || p.status === "cancelled") && (
            <Button testID="checkout-retry" title="Try again" onPress={() => router.replace(p.purpose === "promotion" ? "/growth" : user?.role === "expert" ? "/monetization" : "/wallet")} />
          )}
          <Button testID="checkout-done" title={done ? "Done" : "Check later"} variant="ghost" onPress={() => router.replace(p.purpose === "promotion" ? "/growth" : user?.role === "expert" ? "/monetization" : "/wallet")} />
        </View>
      )}
    </View>
  );
}

export default function Page() {
  return (
    <Guard roles={["customer", "expert"]}>
      <Checkout />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 640, width: "100%", alignSelf: "center" },
});
