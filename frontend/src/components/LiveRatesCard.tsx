import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/src/api";
import { useToast } from "@/src/toast";
import { spacing } from "@/src/theme";
import { Button, Card, Field, ToggleRow, Txt } from "@/src/components/ui";

// Expert's per-minute "Call now" / "Chat now" rates — separate from fixed-price services.
export function LiveRatesCard() {
  const toast = useToast();
  const q = useQuery({ queryKey: ["live-rates"], queryFn: () => api("/expert/live-rates") });
  const [f, setF] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) setF({ ...q.data, call_rate: q.data.call_rate ? String(q.data.call_rate) : "", chat_rate: q.data.chat_rate ? String(q.data.chat_rate) : "" });
  }, [q.data]);
  if (!f) return null;
  const save = async () => {
    setBusy(true);
    try {
      await api("/expert/live-rates", { method: "PUT", body: { call_enabled: f.call_enabled, call_rate: +f.call_rate || 0, chat_enabled: f.chat_enabled, chat_rate: +f.chat_rate || 0 } });
      q.refetch();
      toast("Live rates saved", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card testID="live-rates-card">
      <Txt variant="h3">Live rates (per minute)</Txt>
      <Txt variant="caption">Customers pay these rates for "Call now" and "Chat now". Fixed-price voice/chat packages are added as services below.</Txt>
      <ToggleRow testID="live-call-enabled" label="Accept voice calls" value={f.call_enabled} onChange={(v) => setF({ ...f, call_enabled: v })} />
      {f.call_enabled && <Field testID="live-call-rate" label="Call rate (₹ per minute)" keyboardType="decimal-pad" value={f.call_rate} onChangeText={(v) => setF({ ...f, call_rate: v.replace(/[^\d.]/g, "") })} />}
      <ToggleRow testID="live-chat-enabled" label="Accept chats" value={f.chat_enabled} onChange={(v) => setF({ ...f, chat_enabled: v })} />
      {f.chat_enabled && <Field testID="live-chat-rate" label="Chat rate (₹ per minute)" keyboardType="decimal-pad" value={f.chat_rate} onChangeText={(v) => setF({ ...f, chat_rate: v.replace(/[^\d.]/g, "") })} />}
      <View style={{ marginTop: spacing.xs }}>
        <Button testID="live-rates-save" title="Save live rates" small loading={busy} onPress={save} />
      </View>
    </Card>
  );
}
