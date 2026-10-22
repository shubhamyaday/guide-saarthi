import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { Image } from "expo-image";

import { mediaUrl } from "@/src/api";
import { colors, radius, spacing } from "@/src/theme";
import { ExpertCard, ServiceCard } from "@/src/components/cards";
import { Badge, SectionHeader, Txt } from "@/src/components/ui";

const PAGE_ROUTES: Record<string, string> = { explore: "/explore", wallet: "/wallet", bookings: "/bookings", sessions: "/sessions" };

export function bannerHref(b: any): string | null {
  if (b.action_type === "expert") return `/expert/${b.action_target}`;
  if (b.action_type === "category") return `/category/${b.action_target}`;
  if (b.action_type === "service") return `/service/${b.action_target}`;
  if (b.action_type === "page") return PAGE_ROUTES[b.action_target] ?? null;
  return null;
}

export function BannerCarousel({ banners, preview }: { banners: any[]; preview?: boolean }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const w = Math.min(width, 900) - spacing.lg * 2;
  const [idx, setIdx] = useState(0);
  if (!banners.length) return null;
  return (
    <View style={{ gap: spacing.sm }} testID="home-banner-carousel">
      <ScrollView
        horizontal
        pagingEnabled={false}
        snapToInterval={w + spacing.md}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.md }}
        onScroll={(e) => setIdx(Math.round(e.nativeEvent.contentOffset.x / (w + spacing.md)))}
        scrollEventThrottle={32}
      >
        {banners.map((b, i) => {
          const href = bannerHref(b);
          return (
            <Pressable
              key={b.id}
              testID={`home-banner-${i}`}
              disabled={!href || preview}
              onPress={() => href && router.push(href as any)}
              style={[styles.banner, { width: w }]}
            >
              {b.image_url ? <Image source={{ uri: mediaUrl(b.image_url)! }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
              <View style={styles.bannerShade} />
              <View style={styles.bannerText}>
                {preview && b.status !== "published" && <Badge label={`Draft · ${b.status}`} tone="gold" />}
                <Txt variant="h2" color={colors.onBrand} numberOfLines={2}>{b.title}</Txt>
                {!!b.subtitle && <Txt variant="body" color={colors.onBrand} numberOfLines={2}>{b.subtitle}</Txt>}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {banners.length > 1 && (
        <View style={styles.dots}>
          {banners.map((b, i) => <View key={b.id} style={[styles.dot, i === idx && styles.dotOn]} />)}
        </View>
      )}
    </View>
  );
}

export function HomeSections({ sections, preview }: { sections: any[]; preview?: boolean }) {
  return (
    <>
      {sections.map((s) => (
        <View key={s.id} style={{ gap: spacing.md }} testID={`home-section-${s.id}`}>
          <SectionHeader
            title={s.title}
            caption={s.subtitle || undefined}
            right={s.sponsored ? <Badge label={s.label ?? "Sponsored"} tone="gold" icon="megaphone-outline" testID={`home-section-sponsored-${s.id}`} /> : undefined}
          />
          {s.items.length === 0 ? (
            <Txt variant="caption" style={{ paddingHorizontal: spacing.lg }}>{preview ? "No eligible content right now — hidden for customers." : "Nothing here yet."}</Txt>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
              {s.items.map((it: any) => (s.content === "services" ? <ServiceCard key={it.id} svc={it} /> : <ExpertCard key={it.id} e={it} compact />))}
            </ScrollView>
          )}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  banner: { height: 168, borderRadius: radius.lg, overflow: "hidden", backgroundColor: colors.brand, justifyContent: "flex-end" },
  bannerShade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(20,16,40,0.35)" },
  bannerText: { padding: spacing.lg, gap: 4 },
  dots: { flexDirection: "row", justifyContent: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border },
  dotOn: { backgroundColor: colors.link, width: 16 },
  hList: { paddingHorizontal: spacing.lg, gap: spacing.md },
});
