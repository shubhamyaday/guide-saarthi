import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { colors, spacing } from "@/src/theme";
import { ExpertCard, PublicExpert, PublicService, ServiceCard } from "@/src/components/cards";
import { Guard } from "@/src/components/Guard";
import { Badge, EmptyState, ErrorView, LoadingView, ScreenHeader, SectionHeader, Txt } from "@/src/components/ui";

function CategoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<any[]>("/public/categories") });
  const experts = useQuery({ queryKey: ["cat-experts", id], queryFn: () => api<PublicExpert[]>(`/public/experts?category=${id}`) });
  const services = useQuery({ queryKey: ["cat-services", id], queryFn: () => api<PublicService[]>(`/public/services?category=${id}`) });
  const sp = useQuery({ queryKey: ["cat-sponsored", id], queryFn: () => api<{ top: PublicExpert[]; boost: PublicExpert[]; label: string }>(`/public/sponsored?category=${id}`) });
  const sponsored = [...(sp.data?.top ?? []), ...(sp.data?.boost ?? [])];
  const cat = cats.data?.find((c) => c.id === id);

  return (
    <View style={styles.root}>
      <ScreenHeader title={cat?.name ?? "Category"} subtitle={cat?.description} testID="category-header" />
      {experts.isLoading || services.isLoading ? (
        <LoadingView />
      ) : experts.isError || services.isError ? (
        <ErrorView onRetry={() => (experts.refetch(), services.refetch())} />
      ) : (
        <ScrollView contentContainerStyle={{ paddingVertical: spacing.lg, paddingBottom: insets.bottom + spacing.xl, gap: spacing.xl }}>
          {experts.data!.length === 0 ? (
            <EmptyState
              testID="category-empty-state"
              icon="moon-outline"
              title="No experts here yet"
              message={`We're onboarding verified ${cat?.name ?? ""} experts. Please check back soon.`}
            />
          ) : (
            <>
              {sponsored.length > 0 && (
                <View style={{ gap: spacing.md }} testID="category-sponsored-section">
                  <SectionHeader title="Sponsored" caption="Paid placements · shown separately from the organic results below" right={<Badge label={sp.data!.label} tone="gold" icon="megaphone-outline" />} />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.h}>
                    {sponsored.map((e) => (
                      <ExpertCard key={`sp-${e.id}`} e={e} compact />
                    ))}
                  </ScrollView>
                </View>
              )}
              {services.data!.length > 0 && (
                <View style={{ gap: spacing.md }}>
                  <SectionHeader title="Services" caption={`${services.data!.length} available`} />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.h}>
                    {services.data!.map((s) => (
                      <ServiceCard key={s.id} svc={s} />
                    ))}
                  </ScrollView>
                </View>
              )}
              <View style={{ gap: spacing.md }}>
                <SectionHeader title="Experts" caption="Organic results · ranked by relevance, availability, verification, profile completeness and completed services" />
                <View style={styles.list}>
                  {experts.data!.map((e) => (
                    <ExpertCard key={e.id} e={e} />
                  ))}
                </View>
              </View>
            </>
          )}
          <Txt variant="caption" style={{ textAlign: "center" }}>
            Only approved experts with published services are listed.
          </Txt>
        </ScrollView>
      )}
    </View>
  );
}

export default function Page() {
  return (
    <Guard>
      <CategoryScreen />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  h: { paddingHorizontal: spacing.lg, gap: spacing.md },
  list: { paddingHorizontal: spacing.lg, gap: spacing.md },
});
