"use client";

import * as React from "react";
import {
  ThemeProvider as NextThemesProvider,
  ThemeProviderProps,
} from "next-themes";
import { usePathname } from "next/navigation";

export default function ThemeProvider({
  children,
  ...props
}: ThemeProviderProps) {
  const pathname = usePathname();

  return (
    <NextThemesProvider
      {...props}
      forcedTheme={undefined}
    >
      {children}
    </NextThemesProvider>
  );
}
