import React from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { colors, spacing } from "@/src/theme";
import { Button, Card, EmptyState, ErrorView, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function ForgotPassword() {
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["support"], queryFn: () => api("/public/support") });
  const s = q.data;
  const wa = (s?.support_whatsapp ?? "").replace(/\D/g, "");
  const phone = (s?.support_phone ?? "").replace(/[^\d+]/g, "");
  const msg = encodeURIComponent("Hello Saarthi support, I need help resetting my account password. My registered email is: ");

  return (
    <View style={styles.root}>
      <ScreenHeader title="Reset password" />
      <View style={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
        {q.isLoading ? (
          <LoadingView />
        ) : q.isError ? (
          <ErrorView onRetry={() => q.refetch()} />
        ) : (
          <Card testID="support-card">
            <Txt variant="h2">We're here to help</Txt>
            <Txt variant="body">
              For your security, password resets are handled by our support team. Contact us from your registered phone or share your
              registered email. Once verified, we'll issue a temporary password that you'll change on your next sign in.
            </Txt>
            {!wa && !phone ? (
              <EmptyState
                testID="support-not-configured"
                icon="call-outline"
                title="Support contact coming soon"
                message="Our support number hasn't been published yet. Please try again later."
              />
            ) : (
              <View style={{ gap: spacing.md }}>
                {!!wa && (
                  <Button
                    testID="support-whatsapp-button"
                    title="Message on WhatsApp"
                    icon="logo-whatsapp"
                    onPress={() => Linking.openURL(`https://wa.me/${wa}?text=${msg}`)}
                  />
                )}
                {!!phone && (
                  <Button
                    testID="support-call-button"
                    title={`Call ${s.support_phone}`}
                    icon="call-outline"
                    variant="ghost"
                    onPress={() => Linking.openURL(`tel:${phone}`)}
                  />
                )}
                {!!s.support_hours && (
                  <Txt variant="caption" testID="support-hours">
                    Support hours: {s.support_hours}
                  </Txt>
                )}
              </View>
            )}
          </Card>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 640, width: "100%", alignSelf: "center" },
});
