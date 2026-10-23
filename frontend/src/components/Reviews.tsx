import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Button, Card, Field, Txt } from "@/src/components/ui";

export function Stars({ value, size = 16, onChange, testID }: { value: number; size?: number; onChange?: (v: number) => void; testID?: string }) {
  return (
    <View style={styles.stars} testID={testID}>
      {[1, 2, 3, 4, 5].map((i) => {
        const icon = value >= i ? "star" : value >= i - 0.5 ? "star-half" : "star-outline";
        return onChange ? (
          <Pressable key={i} testID={`${testID}-${i}`} onPress={() => onChange(i)} hitSlop={6} accessibilityLabel={`${i} star${i > 1 ? "s" : ""}`} style={{ padding: 4 }}>
            <Ionicons name={icon} size={size} color={colors.brandPrimary} />
          </Pressable>
        ) : (
          <Ionicons key={i} name={icon} size={size} color={colors.brandPrimary} />
        );
      })}
    </View>
  );
}

export function RatingInline({ avg, count }: { avg?: number | null; count?: number }) {
  if (!count || avg == null) return <Txt variant="caption">New · no reviews yet</Txt>;
  return (
    <View style={styles.inline}>
      <Ionicons name="star" size={13} color={colors.brandPrimary} />
      <Txt variant="caption" color={colors.onSurface}>{avg.toFixed(1)}</Txt>
      <Txt variant="caption">({count})</Txt>
    </View>
  );
}

// Shown on a finished session's receipt for the customer.
export function SessionReview({ sessionId }: { sessionId: string }) {
  const toast = useToast();
  const q = useQuery({ queryKey: ["session-review", sessionId], queryFn: () => api(`/sessions/${sessionId}/review`) });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  if (!q.data) return null;
  if (q.data.review) {
    return (
      <View style={{ gap: 4 }} testID="session-review-done">
        <Txt variant="label">Your review</Txt>
        <Stars value={q.data.review.rating} />
        {!!q.data.review.comment && <Txt variant="caption">{q.data.review.comment}</Txt>}
      </View>
    );
  }
  if (!q.data.can_review) return null;
  const submit = async () => {
    setBusy(true);
    try {
      await api(`/sessions/${sessionId}/review`, { method: "POST", body: { rating, comment } });
      q.refetch();
      toast("Thanks for your review", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: spacing.sm }} testID="session-review-form">
      <Txt variant="label">Rate this session</Txt>
      <Stars value={rating} size={30} onChange={setRating} testID="review-star" />
      <Field testID="review-comment" label="Comment (optional)" multiline maxLength={500} value={comment} onChangeText={setComment} />
      <Button testID="review-submit" title="Submit review" small loading={busy} disabled={!rating} onPress={submit} />
    </View>
  );
}

export function ExpertReviews({ expertId }: { expertId: string }) {
  const q = useQuery({ queryKey: ["expert-reviews", expertId], queryFn: () => api(`/public/experts/${expertId}/reviews`) });
  const d = q.data;
  if (!d) return null;
  return (
    <View style={{ gap: spacing.md }} testID="expert-reviews">
      <Card>
        <View style={styles.inline}>
          <Txt variant="title">{d.avg != null ? d.avg.toFixed(1) : "—"}</Txt>
          <View style={{ gap: 2 }}>
            <Stars value={d.avg ?? 0} />
            <Txt variant="caption">{d.count} review{d.count === 1 ? "" : "s"}</Txt>
          </View>
        </View>
        <Txt variant="caption">{d.note}</Txt>
      </Card>
      {d.items.length === 0 && <Txt variant="caption">No reviews yet.</Txt>}
      {d.items.map((r: any) => (
        <Card key={r.id} testID={`review-${r.id}`}>
          <View style={[styles.inline, { justifyContent: "space-between" }]}>
            <Txt variant="h3">{r.customer_display}</Txt>
            <Stars value={r.rating} size={14} />
          </View>
          {!!r.comment && <Txt variant="body">{r.comment}</Txt>}
          <Txt variant="caption">{r.kind === "voice" ? "Voice call" : r.kind === "chat" ? "Chat" : `Package · ${r.service_title}`} · {formatIST(r.created_at)}</Txt>
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stars: { flexDirection: "row", alignItems: "center", gap: 2 },
  inline: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
