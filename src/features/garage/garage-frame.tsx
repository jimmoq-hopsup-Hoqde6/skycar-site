import Link from 'next/link';
import type { ReactNode } from 'react';
import { GarageIcon } from './garage-icon';
import './garage.css';
import './garage-frame.css';
import { SkycarHome } from '@/components/skycar-logo';

/** The Garage's side menu on wide screens and its top bar. Phones keep the app's own menu at the bottom. */
export function GarageFrame({ children, trail, tools }: { children: ReactNode; trail?: string; tools?: ReactNode }) {
  return <div className="garage-app">
    <aside className="garage-side">
      <SkycarHome/>
      <nav aria-label="Main navigation">
        <Link href="/"><GarageIcon name="home"/>Home</Link>
        <Link href="/garage" aria-current={trail ? 'true' : 'page'}><GarageIcon name="car"/>Your Garage</Link>
        <Link href="/care/request/garage"><GarageIcon name="wrench"/>Request a service</Link>
        <Link href="/garage/jobs"><GarageIcon name="jobs"/>My Jobs</Link>
      </nav>
      <Link className="garage-side-out" href="/auth/sign-out"><GarageIcon name="out"/>Sign out</Link>
    </aside>
    <div className="garage-page">
      <header className="garage-top">
        <SkycarHome/>
        {trail && <nav className="garage-trail" aria-label="Breadcrumb"><Link href="/garage">Garage</Link><GarageIcon name="chevron"/><span aria-current="page">{trail}</span></nav>}
        {tools}
      </header>
      <main className="garage-shell">{children}</main>
    </div>
  </div>;
}
