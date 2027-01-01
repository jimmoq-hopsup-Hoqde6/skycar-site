import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { GarageError, publicVehicle } from '@/domain/garage/vehicles.mjs';
import { createGarageHandler } from './http.mjs';
import { garageRepository } from './repository';
import type { Vehicle } from '@/features/garage/types';
import { createGaragePhotoHandler } from './photo-http.mjs';
import { garagePhotoRepository } from './photo-repository';
import { SecretConfigurationError } from '../supabase/secret-config.mjs';
import { createGaragePhotoReadHandler, garagePhotoReader } from './photo-read.mjs';
import { createGarageCarHandler, garageCarPage } from './car-page.mjs';
import { collectPictures, createLibrary, createSamplePictureHandler, samplePictures } from './sample-picture';

async function garageContext() {
  if (!featureEnabled('GARAGE') || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    throw new GarageError('GARAGE_UNAVAILABLE', 503, 'We can’t reach your Garage just now. Please try again in a moment.');
  }
  const client = await createSupabaseServerClient();
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims?.sub) throw new GarageError('UNAUTHENTICATED', 401, 'Sign in to access your Garage.');
  return { client, userId: data.claims.sub };
}

export const handleGarage = createGarageHandler(async () => {
  const { client, userId } = await garageContext();
  return { repository: garageRepository(client, userId), userId };
});

function trustedClient() {
  try { return createSupabaseTrustedServerClient(); }
  catch { throw new GarageError('CONFIGURATION_UNAVAILABLE', 503, 'Files are unavailable right now. Please try again later.'); }
}

export const handleGarageCar = createGarageCarHandler(async () => {
  const { client, userId } = await garageContext();
  return { repository: garageCarPage({ client, userId, vehicles: garageRepository(client, userId), trusted: trustedClient }), userId };
});

const carPictures = createLibrary(createSupabaseTrustedServerClient);
export const handleSamplePicture = createSamplePictureHandler({
  mode: () => samplePictures(), library: carPictures,
  vehicle: async id => {
    const { client, userId } = await garageContext();
    return publicVehicle(await garageRepository(client, userId).get(id)) as Vehicle;
  },
});
export const collectSamplePictures = async () => samplePictures() !== 'off' ? collectPictures({ library: carPictures }) : 0;

export const handleGaragePhotoRead = createGaragePhotoReadHandler(async () => {
  const { client, userId } = await garageContext();
  return { repository: garagePhotoReader(client, userId), userId };
});

export const handleGaragePhoto = createGaragePhotoHandler(async () => {
  const { client, userId } = await garageContext();
  try {
    return { repository: garagePhotoRepository(createSupabaseTrustedServerClient(), userId) };
  } catch (error) {
    if (error instanceof SecretConfigurationError) {
      throw new GarageError('CONFIGURATION_UNAVAILABLE', 503, 'Photo uploads are unavailable right now. This upload was not saved. Please try again later.');
    }
    throw new GarageError('GARAGE_UNAVAILABLE', 503, 'We can’t reach your Garage just now. Please try again in a moment.');
  }
});
