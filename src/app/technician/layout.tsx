import './technician.css';

/** Every page a technician opens is black and silver. Staff pages share the same parts but stay white, so the dark colours belong to this folder only. */
export default function TechnicianLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="technician-pages">{children}</div>;
}
