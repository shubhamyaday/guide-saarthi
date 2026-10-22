import React from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatPaise } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { colors, spacing } from "@/src/theme";
import { BookingList } from "@/src/components/BookingList";
import { Card, Txt } from "@/src/components/ui";

export default function ExpertBookings() {
  const insets = useSafeAreaInsets();
  const e = useQuery({ queryKey: ["expert-earnings"], queryFn: () => api("/expert/earnings") });
  const s = e.data?.summary;
  return (
    <BookingList
      title="Bookings"
      showCustomer
      bottom={usesNativeTabs ? insets.bottom : 0}
      header={
        <View style={[styles.pad, { paddingTop: insets.top + spacing.sm }]}>
          <Txt variant="title">Bookings</Txt>
          <Card testID="expert-earnings-summary" style={styles.card}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Txt variant="caption">Preliminary earnings</Txt>
                <Txt variant="h3" color={colors.brandPrimary}>{formatPaise(s?.preliminary ?? 0)}</Txt>
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="caption">Awaiting completion</Txt>
                <Txt variant="h3">{formatPaise(s?.awaiting_completion ?? 0)}</Txt>
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="caption">Available for payout</Txt>
                <Txt variant="h3">{formatPaise(0)}</Txt>
              </View>
            </View>
            <Txt variant="caption">Preliminary amounts are before any commission and are not yet payable. Payouts launch in a later phase.</Txt>
          </Card>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.sm },
  card: { padding: spacing.md, gap: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm },
});
