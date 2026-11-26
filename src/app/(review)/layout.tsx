import "~/styles/globals.css";
import "~/styles/musing-type.css";
import "./review.css";

import type { Metadata } from "next";
import type { ReactNode } from "react";

import { portfolioFont } from "~/styles/portfolio-font";

export const metadata: Metadata = {
  title: "Draft review",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function ReviewLayout({ children }: { children: ReactNode }) {
  return (
    <html className={portfolioFont.variable} lang="en">
      <body>{children}</body>
    </html>
  );
}
