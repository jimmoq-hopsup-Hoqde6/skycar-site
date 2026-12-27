"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppIcon } from "./app-icon";
import "./app-dock.css";

const destinations = [
  { label: "Home", href: "/", icon: "home" },
  { label: "Garage", href: "/garage", icon: "garage" },
  { label: "Care", href: "/care/start", icon: "care" },
  { label: "My Jobs", href: "/garage/jobs", icon: "jobs" },
] as const;

export function AppDock() {
  const path = usePathname();
  if (path.startsWith("/auth/") || path.startsWith("/technician/") || path.startsWith("/operations/")) return null;
  const active = path === "/" ? "/" : path.startsWith("/garage/jobs") || path.startsWith("/care/requests/") || path.startsWith("/care/journey/") || path.startsWith("/care/technicians") ? "/garage/jobs" : path.startsWith("/garage") ? "/garage" : path.startsWith("/care/") ? "/care/start" : null;
  return <nav className="app-dock" aria-label="App navigation">{destinations.map(item => <Link key={item.href} href={item.href} aria-current={active === item.href ? "page" : undefined}><AppIcon name={item.icon}/><span>{item.label}</span></Link>)}</nav>;
}
