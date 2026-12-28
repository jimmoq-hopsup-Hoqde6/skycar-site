// Rain around an appointment. Used on the customer's booking, the technician's job and the operations page.
import type { BookingForecast, RainOutlook } from '@/domain/weather/forecast';
import { date } from './types';
import './booking-weather.css';

const shortDay = (value: Date, timeZone: string) => new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone }).format(value).replace(',', '');
const day = (value: string) => shortDay(new Date(value), 'Australia/Adelaide');
// A plain calendar date such as 2027-01-06, already in Adelaide time.
const calendarDay = (value: string) => shortDay(new Date(`${value}T00:00:00Z`), 'UTC');

type Ready = Extract<BookingForecast, { status: 'ready' }>;
const amount = (mm: number) => (mm < 1 ? 'less than 1 mm' : `about ${Math.round(mm)} mm`);
// MET Norway gives a percentage only for the Nordic area; elsewhere the amount is shown instead.
const headline = ({ rain, chance, mm }: Pick<Ready, 'rain' | 'chance' | 'mm'>) =>
  `${rain === 'likely' ? 'Rain likely' : rain === 'possible' ? 'Rain possible' : 'Rain not expected'}${chance !== null ? `, ${chance}%` : rain === 'unlikely' ? '' : `, ${amount(mm)}`}`;

function Credit({ source }: { source: Ready['source'] }) {
  return source === 'practice' ? <>Practice weather for testing, not a real forecast.</>
    : <>Based on data from <a href="https://www.met.no/en" rel="noreferrer" target="_blank">MET Norway</a> (<a href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer license" target="_blank">CC BY 4.0</a>).</>;
}

/** One line under an offered time, while the customer compares quotes. */
export function QuoteWeather({ forecast }: { forecast?: BookingForecast | null }) {
  if (!forecast || forecast.status === 'unavailable') return null;
  if (forecast.status === 'later') return <span className="quote-weather">Rain forecast available from {day(forecast.from)}</span>;
  return <span className="quote-weather" data-rain={forecast.rain}>{headline(forecast)} <small><Credit source={forecast.source} /></small></span>;
}

export function BookingWeather({ role, forecast, supportEmail = null }: { role: 'customer' | 'technician' | 'staff'; forecast?: BookingForecast | null; supportEmail?: string | null }) {
  if (!forecast) return null;
  if (forecast.status === 'later') return <section className="booking-weather" aria-label="Weather"><h2>Weather</h2><p>It’s too early for a reliable forecast. It will show here from {day(forecast.from)}.</p></section>;
  if (forecast.status === 'unavailable') return <section className="booking-weather" aria-label="Weather"><h2>Weather</h2><p>We can’t check the forecast right now. Please look again later.</p></section>;
  return <section className="booking-weather" data-rain={forecast.rain} aria-label="Weather">
    <h2>{headline(forecast)}</h2>
    {forecast.rain === 'likely' && role === 'customer' && <p>If the work can be done under cover, such as in a garage or carport, there may be nothing to change. If not, {supportEmail ? <a href={`mailto:${supportEmail}`}>email Skycar</a> : 'contact Skycar'} and we’ll help you find another day.</p>}
    {forecast.rain === 'likely' && role === 'technician' && <p>Check with the customer that the work can be done under cover. If it can’t, contact Skycar to arrange another day.</p>}
    {forecast.rain === 'likely' && role === 'staff' && <p>Check that the work can be done under cover, or agree on another day with the customer and technician.</p>}
    <p className="booking-weather-source">Around the appointment time. Checked {date(forecast.checked_at)}. <Credit source={forecast.source} /></p>
  </section>;
}

/** Helps a technician avoid wet days when offering a time. */
export function RainOutlookNote({ outlook, postcode }: { outlook: RainOutlook | null; postcode: string }) {
  if (!outlook) return null;
  const list = (rain: 'likely' | 'possible') => outlook.days.filter(item => item.rain === rain).map(item => `${calendarDay(item.date)}${item.chance === null ? '' : ` (${item.chance}%)`}`).join(', ');
  const likely = list('likely'), possible = list('possible');
  return <div className="booking-weather" data-rain={likely ? 'likely' : undefined} role="note" aria-label="Rain forecast">
    <strong>Rain forecast for {postcode}, up to {calendarDay(outlook.until)}</strong>
    {likely && <p>Likely: {likely}</p>}
    {possible && <p>Possible: {possible}</p>}
    {!likely && !possible && <p>No rain expected in working hours.</p>}
    <p className="booking-weather-source"><Credit source={outlook.source} /></p>
  </div>;
}
