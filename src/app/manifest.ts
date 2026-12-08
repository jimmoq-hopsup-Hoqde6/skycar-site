import type { MetadataRoute } from 'next';

// Lets customers and technicians add Skycar to their phone's home screen (#171).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Skycar',
    short_name: 'Skycar',
    description: 'Book car repairs and cleaning, and keep your car’s history in one place.',
    id: '/',
    start_url: '/garage',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0a1420',
    theme_color: '#0a1420',
    categories: ['lifestyle', 'utilities'],
    icons: [
      { src: '/icon/small', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon/large', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon/maskable', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Book a service', short_name: 'Book', url: '/care/request' },
      { name: 'My Garage', short_name: 'Garage', url: '/garage' },
    ],
  };
}
