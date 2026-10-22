import { Guard } from "@/src/components/Guard";
import { RoleTabs } from "@/src/components/RoleTabs";

export default function AdminLayout() {
  return (
    <Guard roles={["admin"]}>
      <RoleTabs
        tabs={[
          { name: "overview", label: "Overview", icon: "grid-outline", sf: "square.grid.2x2.fill" },
          { name: "experts", label: "Experts", icon: "people-outline", sf: "person.2.fill" },
          { name: "catalog", label: "Catalog", icon: "albums-outline", sf: "square.stack.3d.up.fill" },
          { name: "finance", label: "Finance", icon: "wallet-outline", sf: "indianrupeesign.circle.fill" },
        ]}
      />
    </Guard>
  );
}
