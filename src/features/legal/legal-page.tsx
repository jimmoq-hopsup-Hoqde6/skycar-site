import Link from "next/link";
import { readSupportContact, telHref } from "@/domain/care/support-contact";
import { readBusiness } from "@/domain/legal/business.mjs";
import "./legal.css";

export function LegalPage({ title, other, children }: { title: string; other: { href: string; label: string }; children: React.ReactNode }) {
  const business = readBusiness(process.env), contact = readSupportContact(process.env);
  const effective = business.effectiveDate && new Intl.DateTimeFormat("en-AU", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${business.effectiveDate}T00:00:00Z`));
  return <main className="legal-shell" id="main-content">
    <nav className="legal-nav" aria-label="Main navigation"><Link className="legal-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link><Link href={other.href}>{other.label}</Link></nav>
    <h1>{title}</h1>
    {business.draft ? <p className="legal-draft" role="note">This is a draft. It is not in force yet.</p> : <p>In force from {effective}.</p>}
    {children}
    <section className="legal-details" aria-label="Business details">
      <p>{business.legalName ?? "Skycar"}{business.abn && <> · ABN {business.abn}</>}{business.address && <> · {business.address}</>}</p>
      <p>{contact.email && <a href={`mailto:${contact.email}`}>{contact.email}</a>}{contact.email && contact.phone && " · "}{contact.phone && <a href={telHref(contact.phone)}>{contact.phone}</a>}</p>
    </section>
  </main>;
}
