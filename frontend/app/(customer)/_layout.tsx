import { Guard } from "@/src/components/Guard";
import { RoleTabs } from "@/src/components/RoleTabs";

export default function CustomerLayout() {
  return (
    <Guard roles={["customer"]}>
      <RoleTabs
        tabs={[
          { name: "home", label: "Home", icon: "home-outline", sf: "house.fill" },
          { name: "explore", label: "Explore", icon: "search-outline", sf: "magnifyingglass" },
          { name: "account", label: "Profile", icon: "person-circle-outline", sf: "person.crop.circle" },
        ]}
      />
    </Guard>
  );
}
