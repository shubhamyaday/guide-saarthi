import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { API_URL, api, getToken, mediaUrl } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, radius, spacing } from "@/src/theme";
import { usePhotoPicker } from "@/src/components/usePhotoPicker";
import { Badge, Button, Card, Chip, ChipWrap, Field, IconButton, LoadingView, ScreenHeader, Sheet, ToggleRow, Txt } from "@/src/components/ui";
import { uploadForm } from "@/src/utils/upload";

// "YYYY-MM-DD HH:MM" in IST <-> ISO UTC
function istInput(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 330 * 60000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}
function istToIso(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/);
  if (!m) throw new Error("Use YYYY-MM-DD HH:MM (IST)");
  return new Date(`${m[1]}T${m[2] ?? "00:00"}:00+05:30`).toISOString();
}

const ACTIONS = ["none", "expert", "category", "service", "page"];
const PAGES = ["explore", "wallet", "bookings", "sessions"];
const EXPERT_SRC = ["featured", "available_now", "recent", "top_organic", "category", "manual"];
const SERVICE_SRC = ["featured", "popular", "recent", "category", "manual"];

export default function HomeScreenAdmin() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const home = useQuery({ queryKey: ["admin-home"], queryFn: () => api("/admin/home") });
  const banners = useQuery({ queryKey: ["admin-banners"], queryFn: () => api<any[]>("/admin/banners") });
  const cats = useQuery({ queryKey: ["admin-categories"], queryFn: () => api<any[]>("/admin/categories") });
  const experts = useQuery({ queryKey: ["admin-experts", "approved", ""], queryFn: () => api<any[]>("/admin/experts?status=approved") });
  const services = useQuery({ queryKey: ["admin-services", "published", ""], queryFn: () => api<any[]>("/admin/services?status=published") });
  const { pick, sheet } = usePhotoPicker("upload banner images");
  const [b, setB] = useState<any>(null);
  const [s, setS] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const refetch = () => (home.refetch(), banners.refetch());
  const run = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      refetch();
      toast(ok, "success");
      return true;
    } catch (e: any) {
      toast(e.message, "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const uploadImage = async () => {
    const a = await pick();
    if (!a) return;
    setBusy(true);
    try {
      const r = await uploadForm(`${API_URL}/admin/banner-images`, {
        files: { file: { uri: a.uri, name: a.fileName ?? "banner.jpg", mimeType: a.mimeType ?? "image/jpeg" } },
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? "Upload failed");
      setB((x: any) => ({ ...x, image_id: j.image_id, image_url: j.image_url }));
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const saveBanner = async () => {
    let body: any;
    try {
      body = { title: b.title, subtitle: b.subtitle, image_id: b.image_id ?? null, action_type: b.action_type, action_target: b.action_target,
        starts_at: istToIso(b.starts), ends_at: istToIso(b.ends), enabled: b.enabled };
    } catch (e: any) {
      return toast(e.message, "error");
    }
    if (await run(() => api(b.id ? `/admin/banners/${b.id}` : "/admin/banners", { method: b.id ? "PUT" : "POST", body }), "Banner saved")) setB(null);
  };

  const saveSection = async () => {
    let body: any;
    try {
      body = { title: s.title, subtitle: s.subtitle, content: s.content, source: s.source, category_ids: s.category_ids, expert_ids: s.expert_ids,
        service_ids: s.service_ids, max_items: +s.max_items || 10, starts_at: istToIso(s.starts), ends_at: istToIso(s.ends), active: s.active };
    } catch (e: any) {
      return toast(e.message, "error");
    }
    if (await run(() => api(s.id ? `/admin/home/sections/${s.id}` : "/admin/home/sections", { method: s.id ? "PUT" : "POST", body }), "Section saved (publish to go live)")) setS(null);
  };

  const move = (list: any[], i: number, d: number, path: string) => {
    const ids = list.map((x) => x.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(() => api(path, { method: "POST", body: { ids } }), "Order saved");
  };
  const tog = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const targets = b?.action_type === "expert" ? (experts.data ?? []).map((e) => ({ id: e.id, name: e.full_name }))
    : b?.action_type === "category" ? (cats.data ?? []).map((c) => ({ id: c.id, name: c.name }))
    : b?.action_type === "service" ? (services.data ?? []).map((x) => ({ id: x.id, name: x.title }))
    : b?.action_type === "page" ? PAGES.map((p) => ({ id: p, name: p })) : [];
  const h = home.data;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Home screen" subtitle={h?.published_at ? `Published ${formatIST(h.published_at)}` : "Not published"} />
      {!h || !banners.data ? <LoadingView /> : (
        <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card testID="home-publish-card">
            {h.unpublished_changes ? <Badge label="Unpublished section changes" tone="gold" testID="home-unpublished-badge" /> : <Badge label="Customers see the latest layout" tone="success" />}
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button testID="home-preview-button" title="Preview" small variant="ghost" icon="eye-outline" style={{ flex: 1 }} onPress={() => router.push("/admin/home-preview")} />
              <Button testID="home-publish-button" title="Publish layout" small icon="cloud-upload-outline" loading={busy} style={{ flex: 1 }} onPress={() => run(() => api("/admin/home/publish", { method: "POST" }), "Home screen published")} />
            </View>
            <Txt variant="caption">Banners go live individually when published. Section changes go live when you publish the layout.</Txt>
          </Card>

          <View style={styles.between}>
            <Txt variant="h2">Banners</Txt>
            <Button testID="banner-new" title="New" small icon="add" onPress={() => setB({ title: "", subtitle: "", action_type: "none", action_target: "", starts: "", ends: "", enabled: true })} />
          </View>
          {banners.data.map((x, i) => (
            <Card key={x.id} testID={`admin-banner-${x.id}`}>
              <View style={styles.between}>
                <Txt variant="h3" style={{ flex: 1 }}>{i + 1}. {x.title}</Txt>
                <Badge label={x.status} tone={x.status === "published" ? "success" : x.status === "archived" ? "neutral" : "gold"} testID={`admin-banner-status-${x.id}`} />
              </View>
              {x.image_url && <Image source={{ uri: mediaUrl(x.image_url)! }} style={styles.thumb} contentFit="cover" />}
              <Txt variant="caption">→ {x.action_type}{x.action_target ? `: ${x.action_target.slice(0, 12)}` : ""} · {x.enabled ? "Enabled" : "Disabled"} · {x.starts_at ? formatIST(x.starts_at) : "now"} → {x.ends_at ? formatIST(x.ends_at) : "no end"}</Txt>
              <View style={styles.actions}>
                <IconButton testID={`banner-up-${x.id}`} icon="arrow-up" onPress={() => move(banners.data!, i, -1, "/admin/banners/reorder")} />
                <IconButton testID={`banner-down-${x.id}`} icon="arrow-down" onPress={() => move(banners.data!, i, 1, "/admin/banners/reorder")} />
                <Button testID={`banner-edit-${x.id}`} title="Edit" small variant="ghost" onPress={() => setB({ ...x, starts: istInput(x.starts_at), ends: istInput(x.ends_at) })} />
                {x.status !== "published" ? (
                  <Button testID={`banner-publish-${x.id}`} title="Publish" small onPress={() => run(() => api(`/admin/banners/${x.id}/status`, { method: "POST", body: { status: "published" } }), "Banner published")} />
                ) : (
                  <Button testID={`banner-unpublish-${x.id}`} title="Unpublish" small variant="ghost" onPress={() => run(() => api(`/admin/banners/${x.id}/status`, { method: "POST", body: { status: "draft" } }), "Banner unpublished")} />
                )}
                {x.status !== "archived" && <Button testID={`banner-archive-${x.id}`} title="Archive" small variant="danger" onPress={() => run(() => api(`/admin/banners/${x.id}/status`, { method: "POST", body: { status: "archived" } }), "Archived")} />}
              </View>
            </Card>
          ))}

          <View style={styles.between}>
            <Txt variant="h2">Sections</Txt>
            <Button testID="section-new" title="New" small icon="add" onPress={() => setS({ title: "", subtitle: "", content: "experts", source: "featured", category_ids: [], expert_ids: [], service_ids: [], max_items: "10", starts: "", ends: "", active: true })} />
          </View>
          {h.sections.map((x: any, i: number) => (
            <Card key={x.id} testID={`admin-section-${x.id}`}>
              <View style={styles.between}>
                <Txt variant="h3" style={{ flex: 1 }}>{i + 1}. {x.title}</Txt>
                <Badge label={x.active ? "Active" : "Inactive"} tone={x.active ? "success" : "neutral"} />
              </View>
              <Txt variant="caption">{x.content}{x.content !== "sponsored" ? ` · ${x.source}` : " · paid campaigns only, labelled Sponsored"} · max {x.max_items}{x.category_ids.length ? ` · ${x.category_ids.length} categories` : ""}</Txt>
              <View style={styles.actions}>
                <IconButton testID={`section-up-${x.id}`} icon="arrow-up" onPress={() => move(h.sections, i, -1, "/admin/home/sections/reorder")} />
                <IconButton testID={`section-down-${x.id}`} icon="arrow-down" onPress={() => move(h.sections, i, 1, "/admin/home/sections/reorder")} />
                <Button testID={`section-edit-${x.id}`} title="Edit" small variant="ghost" onPress={() => setS({ ...x, max_items: String(x.max_items), starts: istInput(x.starts_at), ends: istInput(x.ends_at) })} />
                <Button testID={`section-delete-${x.id}`} title="Delete" small variant="danger" onPress={() => run(() => api(`/admin/home/sections/${x.id}`, { method: "DELETE" }), "Deleted")} />
              </View>
            </Card>
          ))}
        </KeyboardAwareScrollView>
      )}

      <Sheet visible={!!b} onClose={() => setB(null)} title={b?.id ? "Edit banner" : "New banner"} testID="banner-sheet">
        {b && (
          <KeyboardAwareScrollView style={{ maxHeight: 540 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled" bottomOffset={24}>
            {b.image_url ? <Image source={{ uri: mediaUrl(b.image_url)! }} style={styles.thumb} contentFit="cover" testID="banner-image-preview" /> : <Txt variant="caption">No image yet (required to publish)</Txt>}
            <Button testID="banner-upload-image" title={b.image_url ? "Replace image" : "Upload image"} small variant="ghost" icon="image-outline" loading={busy} onPress={uploadImage} />
            <Field testID="banner-title" label="Title" value={b.title} onChangeText={(v) => setB({ ...b, title: v })} />
            <Field testID="banner-subtitle" label="Subtitle" value={b.subtitle} onChangeText={(v) => setB({ ...b, subtitle: v })} />
            <Txt variant="label">On tap</Txt>
            <ChipWrap>{ACTIONS.map((a) => <Chip key={a} testID={`banner-action-${a}`} label={a} selected={b.action_type === a} onPress={() => setB({ ...b, action_type: a, action_target: "" })} />)}</ChipWrap>
            {targets.length > 0 && <ChipWrap>{targets.slice(0, 40).map((t) => <Chip key={t.id} testID={`banner-target-${t.id}`} label={t.name} selected={b.action_target === t.id} onPress={() => setB({ ...b, action_target: t.id })} />)}</ChipWrap>}
            <Field testID="banner-starts" label="Start (IST, YYYY-MM-DD HH:MM, optional)" value={b.starts} onChangeText={(v) => setB({ ...b, starts: v })} />
            <Field testID="banner-ends" label="End (IST, optional)" value={b.ends} onChangeText={(v) => setB({ ...b, ends: v })} />
            <ToggleRow testID="banner-enabled" label="Enabled" value={b.enabled} onChange={(v) => setB({ ...b, enabled: v })} />
            <Button testID="banner-save" title="Save banner" loading={busy} disabled={!b.title || (b.action_type !== "none" && !b.action_target)} onPress={saveBanner} />
          </KeyboardAwareScrollView>
        )}
      </Sheet>

      <Sheet visible={!!s} onClose={() => setS(null)} title={s?.id ? "Edit section" : "New section"} testID="section-sheet">
        {s && (
          <KeyboardAwareScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled" bottomOffset={24}>
            <Field testID="section-title" label="Title" value={s.title} onChangeText={(v) => setS({ ...s, title: v })} />
            <Field testID="section-subtitle" label="Subtitle (optional)" value={s.subtitle} onChangeText={(v) => setS({ ...s, subtitle: v })} />
            <Txt variant="label">Content</Txt>
            <ChipWrap>{["experts", "services", "sponsored"].map((c) => <Chip key={c} testID={`section-content-${c}`} label={c} selected={s.content === c} onPress={() => setS({ ...s, content: c, source: c === "services" ? "popular" : "featured" })} />)}</ChipWrap>
            {s.content !== "sponsored" ? (
              <>
                <Txt variant="label">Source</Txt>
                <ChipWrap>{(s.content === "experts" ? EXPERT_SRC : SERVICE_SRC).map((c) => <Chip key={c} testID={`section-source-${c}`} label={c.replace("_", " ")} selected={s.source === c} onPress={() => setS({ ...s, source: c })} />)}</ChipWrap>
              </>
            ) : <Txt variant="caption">Shows only active paid home campaigns, always labelled Sponsored.</Txt>}
            <Txt variant="label">Categories (optional filter)</Txt>
            <ChipWrap>{(cats.data ?? []).map((c) => <Chip key={c.id} testID={`section-cat-${c.id}`} label={c.name} selected={s.category_ids.includes(c.id)} onPress={() => setS({ ...s, category_ids: tog(s.category_ids, c.id) })} />)}</ChipWrap>
            {s.source === "manual" && s.content === "experts" && (
              <ChipWrap>{(experts.data ?? []).map((e) => <Chip key={e.id} testID={`section-expert-${e.id}`} label={e.full_name} selected={s.expert_ids.includes(e.id)} onPress={() => setS({ ...s, expert_ids: tog(s.expert_ids, e.id) })} />)}</ChipWrap>
            )}
            {s.source === "manual" && s.content === "services" && (
              <ChipWrap>{(services.data ?? []).map((x) => <Chip key={x.id} testID={`section-service-${x.id}`} label={x.title} selected={s.service_ids.includes(x.id)} onPress={() => setS({ ...s, service_ids: tog(s.service_ids, x.id) })} />)}</ChipWrap>
            )}
            <Field testID="section-max" label="Max items" keyboardType="number-pad" value={s.max_items} onChangeText={(v) => setS({ ...s, max_items: v.replace(/\D/g, "") })} />
            <Field testID="section-starts" label="Start (IST, optional)" value={s.starts} onChangeText={(v) => setS({ ...s, starts: v })} />
            <Field testID="section-ends" label="End (IST, optional)" value={s.ends} onChangeText={(v) => setS({ ...s, ends: v })} />
            <ToggleRow testID="section-active" label="Active" value={s.active} onChange={(v) => setS({ ...s, active: v })} />
            <Button testID="section-save" title="Save section" loading={busy} disabled={s.title.length < 2} onPress={saveSection} />
          </KeyboardAwareScrollView>
        )}
      </Sheet>
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, alignItems: "center" },
  thumb: { width: "100%", height: 120, borderRadius: radius.md, backgroundColor: colors.surfaceTertiary },
});
