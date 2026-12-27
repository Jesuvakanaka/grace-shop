"use client";

import { createContext, useContext, type ReactNode } from "react";
import { VYRA_BRAND, type Brand } from "@/lib/brand";

// ZP-975: the shop's name and logo for client components. src/app/layout.tsx provides it when the server runs several
// businesses; without a provider (today's single shop) it is VYRA.
const BrandContext = createContext<Brand>(VYRA_BRAND);

export function BrandProvider({ brand, children }: { brand: Brand; children: ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

export function useBrand(): Brand {
  return useContext(BrandContext);
}
