import { featureEnabled } from '@/server/env';
import { createBusinessHandlers } from './account-http.mjs';
import { decideBusiness, listBusinesses, readOwnBusiness, submitBusiness } from './account-repository';

export const businessApi = createBusinessHandlers({
  enabled: () => featureEnabled('BUSINESS'),
  read: readOwnBusiness,
  submit: submitBusiness,
  list: listBusinesses,
  decide: decideBusiness,
});
