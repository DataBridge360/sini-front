import type { Metadata } from "next";
import { NoticesDemoView } from "@/components/views/notices-demo-view";

// Demo pública de avisos: el mismo tablero de la app con datos ficticios en
// memoria, sin sesión ni API. Sirve para probar diseños y el flujo del mensaje.
export const metadata: Metadata = {
  title: "Avisos · Demo",
  robots: { index: false, follow: false }
};

export default function NoticesDemoPage() {
  return (
    <main className="app-redesign sp-demo-page">
      <NoticesDemoView />
    </main>
  );
}
