import React from "react";
import { View } from "react-native";
import { Redirect } from "expo-router";

import { Role, routeFor, useAuth } from "@/src/auth";
import { LoadingView } from "@/src/components/ui";
import { colors } from "@/src/theme";

// Client-side routing guard. Authorization is enforced by the server on every request.
export function Guard({ roles, children }: { roles?: Role[]; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading)
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <LoadingView />
      </View>
    );
  if (!user) return <Redirect href="/login" />;
  if (user.must_change_password) return <Redirect href="/change-password" />;
  if (roles && !roles.includes(user.role)) return <Redirect href={routeFor(user)} />;
  return <>{children}</>;
}
