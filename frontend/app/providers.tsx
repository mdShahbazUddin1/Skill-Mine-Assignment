"use client";

import { DeskSessionProvider } from "./desk-session";

export function Providers({ children }: { children: React.ReactNode }) {
  return <DeskSessionProvider>{children}</DeskSessionProvider>;
}
