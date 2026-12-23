import { createApplicationHandlers } from './application-http.mjs';
import { decideApplication, listApplications, readOwnApplication, submitApplication } from './application-repository';

export const applicationApi = createApplicationHandlers({
  read: readOwnApplication,
  submit: submitApplication,
  list: listApplications,
  decide: decideApplication,
});
