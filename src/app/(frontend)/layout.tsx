import "~/styles/globals.css";
import "~/styles/musing-type.css";

import { type Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";

import { SITE_ORIGIN } from "~/seo";
import { SITE_DESCRIPTION, SITE_ICON_URL, SITE_NAME } from "~/site-constants";
import { portfolioFont } from "~/styles/portfolio-font";

export const metadata: Metadata = {
  metadataBase: SITE_ORIGIN,
  title: SITE_NAME,
  description: SITE_DESCRIPTION,
  icons: {
    apple: [{ url: SITE_ICON_URL, type: "image/png" }],
    icon: [{ url: SITE_ICON_URL, type: "image/png" }],
  },
  robots: {
    follow: true,
    index: true,
  },
};

export default function FrontendLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={portfolioFont.variable}>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
