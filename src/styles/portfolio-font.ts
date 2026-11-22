import { IBM_Plex_Sans } from "next/font/google";

export const portfolioFont = IBM_Plex_Sans({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-ibm-plex-sans",
  weight: "variable",
});
