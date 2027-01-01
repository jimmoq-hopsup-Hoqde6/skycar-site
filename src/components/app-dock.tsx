"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { MY_TURN } from "@/features/care/replies/signals";
import { AppIcon } from "./app-icon";
import "./app-dock.css";

const destinations = [
  { label: "Home", href: "/", icon: "home" },
  { label: "Garage", href: "/garage", icon: "garage" },
  { label: "Care", href: "/care/start", icon: "care" },
  { label: "My Jobs", href: "/garage/jobs", icon: "jobs" },
] as const;

const technicianDestinations = [
  { label: "Jobs", href: "/technician/jobs", icon: "jobs" },
  { label: "Calendar", href: "/technician/calendar", icon: "calendar" },
  { label: "Payouts", href: "/technician/payouts", icon: "payouts" },
  { label: "Profile", href: "/technician/profile", icon: "person" },
] as const;

export function AppDock() {
  const path = usePathname();
  // A request sent from this phone without an account is only in My Jobs, so its tab says when it's the customer's turn.
  const [myTurn, setMyTurn] = useState(false);
  useEffect(() => {
    const hear = (event: Event) => setMyTurn((event as CustomEvent<boolean>).detail);
    window.addEventListener(MY_TURN, hear);
    return () => window.removeEventListener(MY_TURN, hear);
  }, []);
  if (path.startsWith("/auth/") || path.startsWith("/operations/") || path === "/technician/apply") return null;
  const technician = path.startsWith("/technician/");
  const active = technician ? (technicianDestinations.find(item => path.startsWith(item.href))?.href ?? "/technician/profile") // the rest opens from there
    : path === "/" ? "/" : path.startsWith("/garage/jobs") || path.startsWith("/care/requests/") || path.startsWith("/care/journey/") || path.startsWith("/care/technicians") ? "/garage/jobs" : path.startsWith("/garage") ? "/garage" : path.startsWith("/care/") ? "/care/start" : null;
  return <nav className="app-dock" aria-label={technician ? "Technician pages" : "App navigation"}>{(technician ? technicianDestinations : destinations).map(item => <Link key={item.href} href={item.href} aria-label={myTurn && item.href === "/garage/jobs" ? "My Jobs, needs you" : undefined} aria-current={active === item.href ? "page" : undefined}><AppIcon name={item.icon}/><span>{item.label}</span>{myTurn && item.href === "/garage/jobs" && <span className="app-dock-dot" aria-hidden="true"/>}</Link>)}</nav>;
}
