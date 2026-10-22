import { Guard } from "@/src/components/Guard";
import { RoleTabs } from "@/src/components/RoleTabs";

export default function CustomerLayout() {
  return (
    <Guard roles={["customer"]}>
      <RoleTabs
        tabs={[
          { name: "home", label: "Home", icon: "home-outline", sf: "house.fill" },
          { name: "explore", label: "Explore", icon: "search-outline", sf: "magnifyingglass" },
          { name: "bookings", label: "Bookings", icon: "calendar-outline", sf: "calendar" },
          { name: "wallet", label: "Wallet", icon: "wallet-outline", sf: "creditcard.fill" },
        ]}
      />
    </Guard>
  );
}
