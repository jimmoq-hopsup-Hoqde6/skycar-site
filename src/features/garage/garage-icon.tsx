const paths = {
  car: 'M4 16v3h2.5v-2h11v2H20v-3M4 16h16v-4l-2-5.5A2 2 0 0 0 16.1 5H7.9A2 2 0 0 0 6 6.500L4 12ZM4 12h16M7 14.2h1.500M15.5 14.200H17',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM4 10h16M8 3v4M16 3v4',
  fuel: 'M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M3.5 20h12M7.5 7.500h4v3h-4ZM14 11h2a1.5 1.5 0 0 1 1.5 1.500V16a1.5 1.5 0 0 0 3 0V9L17.5 6',
  gauge: 'M4.9 18a9 9 0 1 1 14.2 0M12 14l4-4.500M7 13h.01M9 9.200h.01M12 8h.01',
  gears: 'M6 5v14M12 5v14M18 5v7H6M6 5h.01M12 5h.01M18 5h.01',
  plate: 'M4 7h16a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1ZM7 10.500v3M10 10.500v3M13 10.500v3M16.5 10.500v3',
  wrench: 'M14.5 6.500a4.2 4.2 0 0 1 5-3L17 6l1 2 2.2.8 1-1.300a4.2 4.2 0 0 1-6 4L7.5 19.200a2 2 0 0 1-2.8-2.800L12.5 9a4.2 4.2 0 0 1 2-2.500Z',
  document: 'M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h4M8.5 12h7M8.5 16h5',
  shield: 'm12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z',
  camera: 'M4 8h3.500L9 5.500h6L16.5 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM12 16.500a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.400Z',
  bell: 'M6 16.500V11a6 6 0 0 1 12 0v5.500l1.5 1.500h-15ZM10 20.500h4',
  note: 'M5 4h14v10l-5 6H5ZM14 20v-6h5M8.5 8.500h7M8.5 12h4',
  pencil: 'm4 20 1-4.500L16 4.500l3.5 3.500L8.5 19ZM14 6.5 17.5 10',
  check: 'm5 12.5 4.5 4.500L19 7.5', alert: 'M12 4 2.8 20h18.400ZM12 10v4.500M12 17.300h.01', chevron: 'm9 5 7 7-7 7', close: 'm6 6 12 12M18 6 6 18', plus: 'M12 5v14M5 12h14',
  jobs: 'M8 4h8a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM9 4V2h6v2M9 10h6M9 14h6M9 18h3',
  home: 'm3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z', out: 'M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8M10 12h11M17.5 8.5 21 12l-3.5 3.5',
} as const;
export type GarageIconName = keyof typeof paths;
export function GarageIcon({ name }: { name: GarageIconName }) {
  return <svg className="garage-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
