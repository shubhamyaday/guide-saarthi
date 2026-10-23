import React from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api, mediaUrl } from "@/src/api";
import { durationLabel, priceLabel, serviceTypeInfo } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { PublicService } from "@/src/components/cards";
import { Guard } from "@/src/components/Guard";
import { LiveActions } from "@/src/components/LiveActions";
import { Avatar, Badge, Button, Card, EmptyState, ErrorView, InfoRow, LoadingView, ScreenHeader, Txt, VerifiedBadge } from "@/src/components/ui";
import { useAuth } from "@/src/auth";

function ServiceDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["service", id], queryFn: () => api<PublicService>(`/public/services/${id}`) });
  const s = q.data;
  const info = s ? serviceTypeInfo(s.service_type) : null;
  const dur = s ? durationLabel(s) : "";

  return (
    <View style={styles.root}>
      <ScreenHeader title="Service" subtitle={s?.category_name} />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        (q.error as any)?.status === 404 ? (
          <EmptyState testID="service-not-found" icon="close-circle-outline" title="Service unavailable" message="This service is not currently offered." />
        ) : (
          <ErrorView onRetry={() => q.refetch()} />
        )
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Badge label={info!.short} tone="info" icon={info!.icon as any} />
                <Badge label={s!.category_name} tone="gold" />
              </View>
              <Txt variant="title" testID="service-title">
                {s!.title}
              </Txt>
              <Txt variant="title" color={colors.link} testID="service-price">
                {priceLabel(s!)}
              </Txt>
              <Txt variant="caption">{info!.label}</Txt>
            </View>

            {s!.expert && (
              <Pressable testID="service-expert-link" onPress={() => router.push(`/expert/${s!.expert!.id}`)}>
                <Card style={styles.expertRow}>
                  <Avatar uri={mediaUrl(s!.expert.photo_url)} name={s!.expert.full_name} size={52} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                      <Txt variant="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
                        {s!.expert.full_name}
                      </Txt>
                      {s!.expert.verified && <VerifiedBadge />}
                    </View>
                    <Txt variant="caption" numberOfLines={1}>
                      {s!.expert.title || "View profile"}
                    </Txt>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Card>
              </Pressable>
            )}

            <Card>
              <Txt variant="h2">What you get</Txt>
              <Txt variant="body" testID="service-description">
                {s!.description}
              </Txt>
            </Card>
            <Card>
              {!!dur && <InfoRow icon="hourglass-outline" label={s!.service_type === "digital" ? "Delivery" : "Duration"} value={dur.replace("Delivery: ", "")} />}
              {!!s!.availability && <InfoRow icon="calendar-outline" label="Availability / scheduling" value={s!.availability} />}
              {!!s!.instructions && <InfoRow icon="clipboard-outline" label="Before you book" value={s!.instructions} />}
              {!dur && !s!.availability && !s!.instructions && <Txt variant="caption">No additional details provided.</Txt>}
            </Card>
            <View style={styles.privacy}>
              <Ionicons name="lock-closed-outline" size={16} color={colors.link} />
              <Txt variant="caption" color={colors.onSurfaceSecondary} style={{ flex: 1 }}>
                When booking opens, you'll choose exactly which birth details to share with the expert for this service.
              </Txt>
            </View>
          </ScrollView>
          <View style={[styles.sticky, { paddingBottom: insets.bottom + spacing.md }]} testID="service-booking-bar">
            {["scheduled", "digital", "other"].includes(s!.service_type) && user?.role === "customer" ? (
              <Button testID="service-book-button" title={`Book · ${priceLabel(s!)}`} style={{ flex: 1 }} onPress={() => router.push(`/book/${s!.id}`)} />
            ) : ["voice_per_min", "chat_per_min"].includes(s!.service_type) && user?.role === "customer" && s!.expert ? (
              <LiveActions expert={s!.expert} pkg={{ id: s!.id, kind: s!.service_type === "voice_per_min" ? "voice" : "chat", title: s!.title }} />
            ) : (
              <>
                <Ionicons name="hourglass-outline" size={20} color={colors.link} />
                <Txt variant="body" style={{ flex: 1 }}>
                  Only customers can book services.
                </Txt>
              </>
            )}
          </View>
        </>
      )}
    </View>
  );
}

export default function Page() {
  return (
    <Guard>
      <ServiceDetail />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
  expertRow: { flexDirection: "row", alignItems: "center" },
  privacy: { flexDirection: "row", gap: spacing.sm, padding: spacing.md, borderRadius: 12, backgroundColor: colors.purpleSoft },
  sticky: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    backgroundColor: colors.scrim,
    borderTopWidth: 1,
    borderTopColor: "#E9D8B8",
  },
});
