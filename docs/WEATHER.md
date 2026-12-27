# Rain forecasts on bookings

Shows how likely rain is around an appointment, and tells the customer and technician when rain is likely in the next two
days. It never moves or cancels a booking. Off until switched on.

## What people see

- **Customer:** the forecast on each offered time while comparing quotes, and on the booking once a time is chosen.
- **Technician:** wet days in the next nine days while choosing a time to offer, the forecast on their job, and a "Rain
  likely" label in the job list.
- **Skycar staff:** the forecast on the booking they are about to confirm.
- More than nine days ahead: the date the forecast will appear.

The app has no way to move a booking yet, so the message asks people to contact Skycar.

## The rules

They are at the top of `src/domain/weather/forecast.ts`:

| | Chance of rain | If the service gives no chance |
|---|---|---|
| Likely | 60% or more | 1 mm or more |
| Possible | 30% to 59% | 0.2 mm or more |

The forecast comes in six-hour blocks, so it covers the hours around the appointment, not the exact minutes. The wettest
block that touches the appointment counts. A forecast older than 24 hours is never shown.

## Alerts

The scheduled job at `/api/internal/notifications/dispatch` looks at confirmed bookings in the next 48 hours. When rain is
likely it records one alert per appointment time, adds it to the booking's updates and queues an email to each side. The
emails go out once email is switched on ([NOTIFICATIONS.md](NOTIFICATIONS.md)). An email is not sent if the booking has since moved,
started or been cancelled. A refunded booking gets no alert.

## The weather service

[MET Norway](https://docs.api.met.no/doc/TermsOfService) covers the whole world, is free, needs no account, and allows
commercial use with credit under CC BY 4.0, which the pages show. It asks every app to identify itself with a public contact
and gives no service guarantee.

Outside the Nordic area its answers carry an amount of rain but no percentage (checked on its own example for Bolivia,
23 December 2026). So Adelaide bookings are expected to say "Rain likely, about 4 mm". Percentages need another service.

It is sent the middle of the postcode, to about 1 km, and nothing about the customer or booking. One forecast is saved per
postcode and renewed at most every six hours. If the service is down, bookings work as usual without it.

If it stops suiting us, `createMetForecast` in `src/server/weather/met.ts` is the only part to replace. Open-Meteo's paid plan
is the nearest match.

`postcode-areas.json` holds the postcode locations, also used to [match technicians by distance](JOB_DISPATCH.md). Its source publishes them without a stated licence, so check that before
launch or rebuild the file from ABS data. When the service area grows, add the new postcodes there; a test fails until then.

## Switching it on

1. Apply `20270106090000_care_rain_alerts.sql`.
2. Set `WEATHER_FORECAST=practice` on a test site. It shows made-up weather, labelled as practice, and contacts nobody.
3. For real forecasts set `WEATHER_FORECAST=on` and `WEATHER_FORECAST_CONTACT` to the site's public address.
4. Check that a booking in the next few days shows a real forecast.
