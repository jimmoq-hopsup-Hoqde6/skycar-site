begin;

-- Skycar's own library of car pictures. Each row is a picture someone looked at and found right, named by shape and colour,
-- such as "toyota hilux ute 2015 white". The ten-minute job copies it from its address into private-media/car-pictures and then
-- fills in mime_type, so the app never asks the picture company for anything about a customer's car.
alter table public.car_pictures add column address text
  check (address ~ '^https://api\.carimageryapi\.com/img/[a-z0-9/]+\.(webp|png)$');

commit;
