"use client";

import { ThemeProvider } from "@/hooks/ThemeContext";
import { AuthProvider } from "@/hooks/AuthContext";
import { FinanceDataProvider } from "@/hooks/FinanceDataContext";
import AuthGate from "@/components/AuthGate";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AuthGate>
          <FinanceDataProvider>{children}</FinanceDataProvider>
        </AuthGate>
      </AuthProvider>
    </ThemeProvider>
  );
}
