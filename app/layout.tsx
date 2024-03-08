import "./globals.css";
export const metadata = { title: "idempopay — Progression" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
