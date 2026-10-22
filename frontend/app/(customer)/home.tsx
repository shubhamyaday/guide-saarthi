import React from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { usesNativeTabs } from "@/src/navigation";
import { colors, radius, spacing } from "@/src/theme";
import { ExpertCard, PublicExpert, PublicService, ServiceCard } from "@/src/components/cards";
import { Button, EmptyState, ErrorView, LoadingView, SectionHeader, Txt } from "@/src/components/ui";

type Home = {
  categories: { id: string; name: string; icon: string; description: string }[];
  available_now: PublicExpert[];
  featured_experts: PublicExpert[];
  experts: PublicExpert[];
  featured_services: PublicService[];
  latest_services: PublicService[];
  total_experts: number;
};

export default function HomeScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const q = useQuery({ queryKey: ["home"], queryFn: () => api<Home>("/public/home") });
  const first = user?.full_name?.split(" ")[0] ?? "Seeker";

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.brandRow}>
          <Image source={require("../../assets/images/logo.png")} style={styles.logo} contentFit="contain" />
          <View style={{ flex: 1 }}>
            <Txt variant="h2" testID="home-brand">
              Saarthi
            </Txt>
            <Txt variant="caption" color={colors.brandSecondary}>
              Find your guide. Find your way.
            </Txt>
          </View>
          <Pressable testID="home-account-button" onPress={() => router.push("/account")} hitSlop={8}>
            <Ionicons name="person-circle-outline" size={34} color={colors.link} />
          </Pressable>
        </View>
        <Pressable testID="home-search-bar" onPress={() => router.push("/explore")} style={styles.search}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <Txt variant="body" color={colors.muted}>
            Search experts, categories or services
          </Txt>
        </Pressable>
      </View>

      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: bottomChrome + spacing.xl, gap: spacing.xl }}
          refreshControl={<RefreshControl tintColor={colors.link} refreshing={q.isRefetching} onRefresh={() => q.refetch()} />}
        >
          <LinearGradient colors={["#2456A6", "#1A3F7E"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero} testID="home-hero-banner">
            <View style={{ flex: 1, gap: spacing.sm }}>
              <Txt variant="title" color={colors.onBrand} testID="home-greeting">
                Namaste, {first}
              </Txt>
              <Txt variant="body" color="#E6ECF8">Guidance for a brighter tomorrow. Choose a path and find the right guide.</Txt>
              <Pressable testID="home-hero-explore" onPress={() => router.push("/explore")} style={styles.heroBtn}>
                <Txt variant="label" color={colors.onBrandPrimary}>Explore experts</Txt>
                <Ionicons name="arrow-forward" size={14} color={colors.onBrandPrimary} />
              </Pressable>
            </View>
            <Image source={require("../../assets/images/logo.png")} style={styles.heroLogo} contentFit="contain" />
          </LinearGradient>

          <View style={{ gap: spacing.md }}>
            <SectionHeader title="Categories" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
              {q.data!.categories.map((c) => (
                <Pressable
                  key={c.id}
                  testID={`home-category-${c.id}`}
                  onPress={() => router.push(`/category/${c.id}`)}
                  style={({ pressed }) => [styles.cat, { opacity: pressed ? 0.8 : 1 }]}
                >
                  <View style={styles.catIcon}>
                    <Ionicons name={(c.icon || "sparkles-outline") as any} size={24} color={colors.link} />
                  </View>
                  <Txt variant="caption" color={colors.onSurface} numberOfLines={2} style={{ textAlign: "center" }}>
                    {c.name}
                  </Txt>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {q.data!.total_experts === 0 ? (
            <EmptyState
              testID="home-empty-state"
              icon="moon-outline"
              title="Our guides are arriving"
              message="No experts are listed yet. Verified guides will appear here as soon as they publish their services."
              action={<Button testID="home-explore-categories-button" title="Explore categories" small variant="ghost" onPress={() => router.push("/explore")} />}
            />
          ) : (
            <>
              {q.data!.available_now.length > 0 && (
                <View style={{ gap: spacing.md }} testID="home-available-now-section">
                  <SectionHeader title="Available now" caption="Experts who are online at the moment" />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
                    {q.data!.available_now.map((e) => (
                      <ExpertCard key={e.id} e={e} compact />
                    ))}
                  </ScrollView>
                </View>
              )}
              {q.data!.featured_experts.length > 0 && (
                <View style={{ gap: spacing.md }} testID="home-featured-section">
                  <SectionHeader title="Featured guides" caption="Handpicked by Saarthi" />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
                    {q.data!.featured_experts.map((e) => (
                      <ExpertCard key={e.id} e={e} compact />
                    ))}
                  </ScrollView>
                </View>
              )}
              {q.data!.featured_services.length > 0 && (
                <View style={{ gap: spacing.md }} testID="home-popular-services-section">
                  <SectionHeader title="Popular services" caption="Curated by Saarthi" />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
                    {q.data!.featured_services.map((s) => (
                      <ServiceCard key={s.id} svc={s} />
                    ))}
                  </ScrollView>
                </View>
              )}
              {q.data!.latest_services.length > 0 && (
                <View style={{ gap: spacing.md }} testID="home-new-services-section">
                  <SectionHeader title="New services" />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hList}>
                    {q.data!.latest_services.map((s) => (
                      <ServiceCard key={s.id} svc={s} />
                    ))}
                  </ScrollView>
                </View>
              )}
              <View style={{ gap: spacing.md }} testID="home-experts-section">
                <SectionHeader
                  title="Our experts"
                  right={
                    <Pressable testID="home-see-all-experts" onPress={() => router.push("/explore")} hitSlop={8}>
                      <Txt variant="label" color={colors.link}>
                        See all
                      </Txt>
                    </Pressable>
                  }
                />
                <View style={styles.list}>
                  {q.data!.experts.map((e) => (
                    <ExpertCard key={e.id} e={e} />
                  ))}
                </View>
              </View>
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  logo: { width: 44, height: 44 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    height: 48,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surfaceTertiary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  hero: { marginHorizontal: spacing.lg, marginTop: spacing.lg, borderRadius: radius.lg, padding: spacing.xl, flexDirection: "row", alignItems: "center", gap: spacing.md, overflow: "hidden" },
  heroBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: colors.brandPrimary, borderRadius: radius.pill, paddingHorizontal: spacing.lg, height: 36, marginTop: spacing.xs },
  heroLogo: { width: 96, height: 96, borderRadius: 48 },
  hList: { paddingHorizontal: spacing.lg, gap: spacing.md },
  cat: { width: 92, alignItems: "center", gap: spacing.sm },
  catIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: "#E9D8B8",
    alignItems: "center",
    justifyContent: "center",
  },
  list: { paddingHorizontal: spacing.lg, gap: spacing.md },
});
