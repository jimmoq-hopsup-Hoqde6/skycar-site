import { createTechnicianPhotoHandlers } from './photo-http.mjs';
import { decidePhoto, listPhotos, readPhotoState, savePhoto, viewPhoto } from './photo-repository';

export const technicianPhotoApi = createTechnicianPhotoHandlers({ state: readPhotoState, save: savePhoto, view: viewPhoto, list: listPhotos, decide: decidePhoto });
