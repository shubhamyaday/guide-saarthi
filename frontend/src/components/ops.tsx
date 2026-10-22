import React from "react";
import { StyleSheet, View } from "react-native";

import { formatPaise } from "@/src/format";
import { colors, radius, spacing } from "@/src/theme";
import { Txt } from "@/src/components/ui";

type Tone = "gold" | "success" | "error" | "neutral" | "info";

export const V_STATUS: Record<string, { label: string; tone: Tone }> = {
  not_submitted: { label: "Not submitted", tone: "neutral" },
  submitted: { label: "Under review", tone: "info" },
  needs_info: { label: "More info needed", tone: "gold" },
  approved: { label: "Verified", tone: "success" },
  rejected: { label: "Not approved", tone: "error" },
  revoked: { label: "Revoked", tone: "error" },
};

export const PO_STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: "Requested", tone: "gold" },
  under_review: { label: "Under review", tone: "info" },
  on_hold: { label: "On hold", tone: "gold" },
  approved: { label: "Approved", tone: "info" },
  processing: { label: "Processing", tone: "info" },
  paid: { label: "Paid", tone: "success" },
  rejected: { label: "Rejected", tone: "error" },
  failed: { label: "Failed", tone: "error" },
};

export const CAMP_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending_payment: { label: "Pending payment", tone: "gold" },
  scheduled: { label: "Scheduled", tone: "info" },
  active: { label: "Active", tone: "success" },
  completed: { label: "Completed", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "error" },
  refunded: { label: "Refunded", tone: "error" },
  refund_processing: { label: "Refund processing", tone: "gold" },
};

export function Stat({ label, value, testID, money = true }: { label: string; value: number; testID: string; money?: boolean }) {
  return (
    <View style={styles.stat} testID={testID}>
      <Txt variant="h3">{money ? formatPaise(value) : String(value)}</Txt>
      <Txt variant="caption">{label}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  stat: { flexGrow: 1, flexBasis: "30%", minWidth: 100, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceTertiary },
});
