import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api, mediaUrl } from "@/src/api";
import { RatingInline } from "@/src/components/Reviews";
import { durationLabel, formatINR, priceLabel, serviceTypeInfo } from "@/src/format";
import { colors, radius, spacing } from "@/src/theme";
import { Avatar, Badge, Txt, VerifiedBadge } from "@/src/components/ui";

export type PublicExpert = {
  id: string;
  full_name: string;
  title: string;
  photo_url: string | null;
  bio: string;
  languages: string[];
  years_experience: number;
  specializations: string[];
  categories: { id: string; name: string }[];
  location: string;
  verified: boolean;
  available_now: boolean;
  call_enabled: boolean;
  chat_enabled: boolean;
  availability_notes: string;
  call_rate: number | null;
  chat_rate: number | null;
  starting_price: number | null;
  featured: boolean;
  service_count: number;
  services?: PublicService[];
  sponsored?: boolean;
  rating_avg?: number | null;
  rating_count?: number;
  sponsor_label?: string;
  campaign_id?: string;
};

function SponsoredTag({ e }: { e: PublicExpert }) {
  return e.sponsored ? <Badge testID={`sponsored-label-${e.id}`} label={e.sponsor_label ?? "Sponsored"} tone="gold" icon="megaphone-outline" /> : null;
}

export type PublicService = {
  id: string;
  title: string;
  category_id: string;
  category_name: string;
  description: string;
  price: number;
  service_type: string;
  duration_minutes?: number | null;
  delivery_time?: string;
  instructions?: string;
  availability?: string;
  expert_id: string;
  expert?: { id: string; full_name: string; title: string; photo_url: string | null; verified: boolean; available_now: boolean };
  status?: string;
  hidden?: boolean;
  moderation_reason?: string;
  expert_name?: string;
  updated_at?: string;
  created_at?: string;
};

export function ExpertCard({ e, compact }: { e: PublicExpert; compact?: boolean }) {
  const router = useRouter();
  const open = () => {
    if (e.campaign_id) api(`/public/campaigns/${e.campaign_id}/click`, { method: "POST" }).catch(() => {});
    router.push(`/expert/${e.id}`);
  };
  if (compact) {
    return (
      <Pressable testID={`expert-card-${e.id}`} onPress={open} style={({ pressed }) => [s.compact, { opacity: pressed ? 0.85 : 1 }]}>
        <SponsoredTag e={e} />
        <View>
          <Avatar uri={mediaUrl(e.photo_url)} name={e.full_name} size={72} />
          {e.available_now && <View style={s.dot} />}
        </View>
        <Txt variant="h3" numberOfLines={1} style={s.centerText}>
          {e.full_name}
        </Txt>
        <Txt variant="caption" numberOfLines={1} style={s.centerText}>
          {e.title || e.categories[0]?.name || "Expert"}
        </Txt>
        <RatingInline avg={e.rating_avg} count={e.rating_count} />
        {e.starting_price !== null && (
          <Txt variant="caption" color={colors.brandSecondary}>
            From {formatINR(e.starting_price)}
          </Txt>
        )}
      </Pressable>
    );
  }
  return (
    <Pressable testID={`expert-card-${e.id}`} onPress={open} style={({ pressed }) => [s.card, { opacity: pressed ? 0.88 : 1 }]}>
      <View>
        <Avatar uri={mediaUrl(e.photo_url)} name={e.full_name} size={64} />
        {e.available_now && <View style={s.dot} />}
      </View>
      <View style={s.body}>
        <View style={s.nameRow}>
          <Txt variant="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
            {e.full_name}
          </Txt>
          {e.verified && <VerifiedBadge />}
        </View>
        <SponsoredTag e={e} />
        <RatingInline avg={e.rating_avg} count={e.rating_count} />
        {!!e.title && (
          <Txt variant="caption" numberOfLines={1}>
            {e.title}
          </Txt>
        )}
        <View style={s.meta}>
          {e.years_experience > 0 && <Badge label={`${e.years_experience} yrs exp`} />}
          {e.languages.slice(0, 2).map((l) => (
            <Badge key={l} label={l} tone="info" />
          ))}
          {e.available_now && <Badge label="Available now" tone="success" />}
        </View>
        <View style={s.priceRow}>
          {e.call_rate !== null && (
            <View style={s.rate}>
              <Ionicons name="call-outline" size={13} color={colors.link} />
              <Txt variant="caption" color={colors.brandSecondary}>
                {formatINR(e.call_rate)}/min
              </Txt>
            </View>
          )}
          {e.chat_rate !== null && (
            <View style={s.rate}>
              <Ionicons name="chatbubble-outline" size={13} color={colors.link} />
              <Txt variant="caption" color={colors.brandSecondary}>
                {formatINR(e.chat_rate)}/min
              </Txt>
            </View>
          )}
          {e.call_rate === null && e.chat_rate === null && e.starting_price !== null && (
            <Txt variant="caption" color={colors.brandSecondary}>
              Services from {formatINR(e.starting_price)}
            </Txt>
          )}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

export function ServiceCard({ svc, showExpert = true, wide }: { svc: PublicService; showExpert?: boolean; wide?: boolean }) {
  const router = useRouter();
  const info = serviceTypeInfo(svc.service_type);
  const dur = durationLabel(svc);
  return (
    <Pressable
      testID={`service-card-${svc.id}`}
      onPress={() => router.push(`/service/${svc.id}`)}
      style={({ pressed }) => [s.svc, wide ? s.svcWide : s.svcNarrow, { opacity: pressed ? 0.88 : 1 }]}
    >
      <View style={s.svcTop}>
        <View style={s.svcIcon}>
          <Ionicons name={info.icon as any} size={18} color={colors.link} />
        </View>
        <Badge label={info.short} tone="info" />
      </View>
      <Txt variant="h3" numberOfLines={2}>
        {svc.title}
      </Txt>
      <Txt variant="caption" numberOfLines={1}>
        {svc.category_name}
        {dur ? ` · ${dur}` : ""}
      </Txt>
      {showExpert && svc.expert && (
        <Txt variant="caption" numberOfLines={1} color={colors.onSurfaceSecondary}>
          by {svc.expert.full_name}
        </Txt>
      )}
      <Txt variant="h3" color={colors.link}>
        {priceLabel(svc)}
      </Txt>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  body: { flex: 1, gap: 4 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  meta: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  priceRow: { flexDirection: "row", gap: spacing.md, marginTop: 2 },
  rate: { flexDirection: "row", alignItems: "center", gap: 4 },
  dot: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.success,
    borderWidth: 2,
    borderColor: colors.surfaceSecondary,
  },
  compact: {
    width: 140,
    alignItems: "center",
    gap: 4,
    padding: spacing.md,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  centerText: { textAlign: "center" },
  svc: {
    padding: spacing.lg,
    gap: 6,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  svcNarrow: { width: 220 },
  svcWide: {},
  svcTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  svcIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.goldSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
