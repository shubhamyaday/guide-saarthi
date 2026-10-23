import React, { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api, mediaUrl } from "@/src/api";
import { formatINR } from "@/src/format";
import { colors, radius, spacing } from "@/src/theme";
import { PublicExpert, ServiceCard } from "@/src/components/cards";
import { Guard } from "@/src/components/Guard";
import { LiveActions } from "@/src/components/LiveActions";
import { useAuth } from "@/src/auth";
import { ExpertReviews, RatingInline } from "@/src/components/Reviews";
import { Avatar, Badge, Card, Chip, ChipRow, ChipWrap, EmptyState, ErrorView, InfoRow, LoadingView, ScreenHeader, Txt, VerifiedBadge } from "@/src/components/ui";

function ExpertProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<"about" | "services" | "reviews">("about");
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["expert", id], queryFn: () => api<PublicExpert>(`/public/experts/${id}`) });
  const e = q.data;

  return (
    <View style={styles.root}>
      <ScreenHeader title={e?.full_name ?? "Expert"} subtitle={e?.title} testID="expert-profile-header" />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        (q.error as any)?.status === 404 ? (
          <EmptyState testID="expert-not-found" icon="person-remove-outline" title="Expert unavailable" message="This profile is not currently listed." />
        ) : (
          <ErrorView onRetry={() => q.refetch()} />
        )
      ) : (
        <>
          <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl, gap: spacing.lg }}>
            <LinearGradient colors={["#FDEBC2", colors.surface]} style={styles.cover}>
              <Avatar testID="expert-profile-photo" uri={mediaUrl(e!.photo_url)} name={e!.full_name} size={104} />
              <View style={styles.center}>
                <Txt variant="title" testID="expert-profile-name" style={{ textAlign: "center" }}>
                  {e!.full_name}
                </Txt>
                {!!e!.title && (
                  <Txt variant="body" color={colors.brandSecondary} testID="expert-profile-title" style={{ textAlign: "center" }}>
                    {e!.title}
                  </Txt>
                )}
              </View>
              <View style={styles.badges}>
                {e!.verified && <VerifiedBadge />}
                <RatingInline avg={e!.rating_avg} count={e!.rating_count} />
                {e!.available_now ? <Badge label="Available now" tone="success" icon="radio-button-on" /> : <Badge label="Offline" />}
                {e!.years_experience > 0 && <Badge label={`${e!.years_experience} yrs experience`} tone="info" />}
              </View>
              <View style={styles.rates}>
                <View style={styles.rateBox} testID="expert-call-rate">
                  <Ionicons name="call-outline" size={18} color={colors.link} />
                  <Txt variant="caption">Call</Txt>
                  <Txt variant="h3">{e!.call_rate !== null ? `${formatINR(e!.call_rate)}/min` : e!.call_enabled ? "Rate not set" : "Not offered"}</Txt>
                </View>
                <View style={styles.rateBox} testID="expert-chat-rate">
                  <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.link} />
                  <Txt variant="caption">Chat</Txt>
                  <Txt variant="h3">{e!.chat_rate !== null ? `${formatINR(e!.chat_rate)}/min` : e!.chat_enabled ? "Rate not set" : "Not offered"}</Txt>
                </View>
              </View>
            </LinearGradient>

            <ChipRow>
              <Chip testID="expert-tab-about" label="About" selected={tab === "about"} onPress={() => setTab("about")} />
              <Chip testID="expert-tab-services" label={`Services (${e!.services?.length ?? 0})`} selected={tab === "services"} onPress={() => setTab("services")} />
              <Chip testID="expert-tab-reviews" label={`Reviews (${e!.rating_count ?? 0})`} selected={tab === "reviews"} onPress={() => setTab("reviews")} />
            </ChipRow>

            {tab === "about" ? (
              <View style={styles.pad}>
                <Card>
                  <Txt variant="h2">About</Txt>
                  <Txt variant="body" testID="expert-profile-bio">
                    {e!.bio || "This expert hasn't added a biography yet."}
                  </Txt>
                </Card>
                <Card>
                  <InfoRow icon="grid-outline" label="Categories" value={e!.categories.map((c) => c.name).join(", ") || "—"} />
                  <InfoRow icon="language-outline" label="Languages" value={e!.languages.join(", ") || "—"} />
                  <InfoRow icon="ribbon-outline" label="Experience" value={e!.years_experience ? `${e!.years_experience} years` : "—"} />
                  {!!e!.location && <InfoRow icon="location-outline" label="Service area" value={e!.location} />}
                  {!!e!.availability_notes && <InfoRow icon="time-outline" label="Availability" value={e!.availability_notes} />}
                </Card>
                {e!.specializations.length > 0 && (
                  <Card>
                    <Txt variant="h2">Specializations</Txt>
                    <ChipWrap>
                      {e!.specializations.map((s) => (
                        <Badge key={s} label={s} tone="gold" />
                      ))}
                    </ChipWrap>
                  </Card>
                )}
              </View>
            ) : tab === "reviews" ? (
              <View style={styles.pad}>
                <ExpertReviews expertId={e!.id} />
              </View>
            ) : (
              <View style={styles.pad} testID="expert-services-list">
                {(e!.services ?? []).map((s) => (
                  <ServiceCard key={s.id} svc={s} showExpert={false} wide />
                ))}
              </View>
            )}
          </ScrollView>
          <View style={[styles.sticky, { paddingBottom: insets.bottom + spacing.md }]} testID="expert-live-bar">
            {user?.role === "customer" && (e!.call_rate !== null || e!.chat_rate !== null) ? (
              <LiveActions expert={e} />
            ) : (
              <>
                <Ionicons name="hourglass-outline" size={20} color={colors.link} />
                <Txt variant="body" style={{ flex: 1 }}>
                  {e!.available_now ? "Open a service to book it with your wallet." : "Expert is offline. You can still book services."}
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
      <ExpertProfile />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  cover: { alignItems: "center", paddingTop: spacing.xl, paddingHorizontal: spacing.lg, gap: spacing.md },
  center: { alignItems: "center", gap: 2 },
  badges: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: spacing.sm },
  rates: { flexDirection: "row", gap: spacing.md, alignSelf: "stretch" },
  rateBox: {
    flex: 1,
    alignItems: "center",
    gap: 2,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pad: { paddingHorizontal: spacing.lg, gap: spacing.md },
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
