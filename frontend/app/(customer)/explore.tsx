import React, { useEffect, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { usesNativeTabs } from "@/src/navigation";
import { colors, spacing } from "@/src/theme";
import { ExpertCard, PublicExpert, PublicService, ServiceCard } from "@/src/components/cards";
import { Chip, ChipRow, EmptyState, ErrorView, Field, LoadingView, Txt } from "@/src/components/ui";

const PRICES = [
  { label: "Any price", value: "" },
  { label: "Up to ₹50", value: "50" },
  { label: "Up to ₹200", value: "200" },
  { label: "Up to ₹500", value: "500" },
  { label: "Up to ₹1,000", value: "1000" },
  { label: "Up to ₹5,000", value: "5000" },
];

function useDebounced(v: string, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export default function Explore() {
  const params = useLocalSearchParams<{ category?: string }>();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [mode, setMode] = useState<"experts" | "services">("experts");
  const [text, setText] = useState("");
  const [category, setCategory] = useState(params.category ?? "");
  const [language, setLanguage] = useState("");
  const [price, setPrice] = useState("");
  const [available, setAvailable] = useState(false);
  const qtext = useDebounced(text);

  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<any[]>("/public/categories") });
  const langs = useQuery({ queryKey: ["languages"], queryFn: () => api<string[]>("/public/languages") });

  const qs = new URLSearchParams();
  if (qtext.trim()) qs.set("q", qtext.trim());
  if (category) qs.set("category", category);
  if (price) qs.set("max_price", price);
  if (mode === "experts") {
    if (language) qs.set("language", language);
    if (available) qs.set("available", "true");
  }
  const path = `/public/${mode}?${qs.toString()}`;
  const results = useQuery({ queryKey: ["search", path], queryFn: () => api<any[]>(path) });

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.pad}>
          <Txt variant="title">Explore</Txt>
          <Field
            testID="explore-search-input"
            placeholder="Search by expert, category or service"
            value={text}
            onChangeText={setText}
            returnKeyType="search"
            autoCorrect={false}
          />
        </View>
        <ChipRow>
          <Chip testID="explore-mode-experts" label="Experts" icon="people-outline" selected={mode === "experts"} onPress={() => setMode("experts")} />
          <Chip testID="explore-mode-services" label="Services" icon="sparkles-outline" selected={mode === "services"} onPress={() => setMode("services")} />
          {mode === "experts" && (
            <Chip testID="explore-filter-available" label="Available now" icon="radio-button-on-outline" selected={available} onPress={() => setAvailable(!available)} />
          )}
          {PRICES.map((p) => (
            <Chip key={p.value || "any"} testID={`explore-price-${p.value || "any"}`} label={p.label} selected={price === p.value} onPress={() => setPrice(p.value)} />
          ))}
        </ChipRow>
        <ChipRow>
          <Chip testID="explore-category-all" label="All categories" selected={!category} onPress={() => setCategory("")} />
          {(cats.data ?? []).map((c) => (
            <Chip key={c.id} testID={`explore-category-${c.slug}`} label={c.name} selected={category === c.id} onPress={() => setCategory(category === c.id ? "" : c.id)} />
          ))}
        </ChipRow>
        {mode === "experts" && (langs.data ?? []).length > 0 && (
          <ChipRow>
            <Chip testID="explore-language-all" label="All languages" selected={!language} onPress={() => setLanguage("")} />
            {(langs.data ?? []).map((l) => (
              <Chip key={l} testID={`explore-language-${l}`} label={l} selected={language === l} onPress={() => setLanguage(language === l ? "" : l)} />
            ))}
          </ChipRow>
        )}
      </View>
      {results.isLoading ? (
        <LoadingView />
      ) : results.isError ? (
        <ErrorView onRetry={() => results.refetch()} />
      ) : (
        <FlatList
          testID="explore-results-list"
          data={results.data}
          keyExtractor={(i) => i.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: bottomChrome + spacing.xl }]}
          ListHeaderComponent={
            <Txt variant="caption" testID="explore-results-count">
              {results.data!.length} {mode === "experts" ? "expert" : "service"}
              {results.data!.length === 1 ? "" : "s"} found
            </Txt>
          }
          ListEmptyComponent={
            <EmptyState
              testID="explore-empty-state"
              icon="search-outline"
              title={mode === "experts" ? "No experts found" : "No services found"}
              message="Try a different search or clear some filters."
            />
          }
          renderItem={({ item }) =>
            mode === "experts" ? <ExpertCard e={item as PublicExpert} /> : <ServiceCard svc={item as PublicService} wide />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.divider },
  pad: { paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: spacing.xs },
  list: { padding: spacing.lg, gap: spacing.md },
});
