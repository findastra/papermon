import type { Metadata } from "next";
import "./globals.css";
export const metadata:Metadata={title:"Paper Girl — Your daily science rabbit hole",description:"Discover real science in three short sections. Collect Paper Girl Cards, build your stack, and share a little curiosity. Free to explore.",icons:{icon:"/favicon.svg",shortcut:"/favicon.svg"}};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
