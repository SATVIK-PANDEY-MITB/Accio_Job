import { Crosshair, X } from 'lucide-react';
import { useState } from 'react';
import { ALLERGENS, CITIES, DIETS, type City, type Diet, type Profile } from '../../../shared/types.ts';
import { allergenLabel, cn, DIET_HINT, DIET_LABEL } from '../lib/format.ts';
import { Button, Chip, DietMark } from './ui.tsx';

export interface Preferences { diet: Diet; allergens: string[]; city: City; address: string; budget: string; lat?: number; lng?: number }
export const fromProfile = (p: Profile): Preferences => ({ diet: p.diet, allergens: [...p.allergens, ...p.untrackedAllergens], city: p.city as City, address: p.address, budget: p.defaultBudgetPaise ? String(p.defaultBudgetPaise / 100) : '' });
export const toBody = (p: Preferences) => ({ diet: p.diet, allergens: p.allergens, city: p.city, address: p.address, budget: p.budget ? Number(p.budget) : null, ...(p.lat !== undefined ? { lat: p.lat, lng: p.lng } : {}) });
export type Change = (patch: Partial<Preferences>) => void;

export function DietPicker({ value, onChange }: { value: Diet; onChange: Change }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="sr-only">Diet</legend>
      {DIETS.map((d) => (
        <label key={d} className={cn('flex cursor-pointer items-start gap-3 rounded-2xl border-2 bg-paper p-4 transition has-focus-visible:outline-3 has-focus-visible:outline-saffron-deep', value === d ? 'border-saffron' : 'border-line hover:border-ink/30')}>
          <input type="radio" name="diet" value={d} checked={value === d} onChange={() => onChange({ diet: d })} className="sr-only" />
          <span className="pt-1" aria-hidden><DietMark type={d === 'nonveg' ? 'nonveg' : d === 'eggetarian' ? 'egg' : 'veg'} /></span>
          <span><span className="block font-semibold">{DIET_LABEL[d]}</span><span className="text-sm text-soft">{DIET_HINT[d]}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

export function AllergenPicker({ value, onChange }: { value: string[]; onChange: Change }) {
  const [other, setOther] = useState('');
  const known = new Set<string>(ALLERGENS);
  const toggle = (a: string) => onChange({ allergens: value.includes(a) ? value.filter((x) => x !== a) : [...value, a] });
  const add = () => { const v = other.trim().toLowerCase(); if (v && !value.includes(v)) onChange({ allergens: [...value, v] }); setOther(''); };
  return (
    <fieldset>
      <legend className="sr-only">Allergies</legend>
      <div className="flex flex-wrap gap-2">
        {ALLERGENS.map((a) => <Chip key={a} active={value.includes(a)} onClick={() => toggle(a)}>{allergenLabel(a)}</Chip>)}
        {value.filter((a) => !known.has(a)).map((a) => <Chip key={a} active onClick={() => toggle(a)} aria-label={`Remove ${a}`} className="inline-flex items-center gap-1.5">{a}<X className="size-3.5" aria-hidden /></Chip>)}
      </div>
      <div className="mt-3 flex max-w-md gap-2">
        <label htmlFor="other-allergy" className="sr-only">Another allergy</label>
        <input id="other-allergy" className="field" value={other} maxLength={40} placeholder="Something else, e.g. mustard" onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <Button tone="outline" onClick={add} disabled={!other.trim()}>Add</Button>
      </div>
      <p className="mt-2 max-w-prose text-sm text-soft">Restaurants list the seven allergens above. For anything else, Genie can only check dish names, and will tell you so.</p>
    </fieldset>
  );
}

export function PlaceFields({ value, onChange }: { value: Preferences; onChange: Change }) {
  const [locating, setLocating] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const locate = () => {
    setLocating('busy');
    navigator.geolocation.getCurrentPosition((p) => { onChange({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocating('done'); }, () => setLocating('failed'), { timeout: 10_000 });
  };
  return (
    <div className="grid gap-4">
      <div><label htmlFor="city" className="mb-1.5 block font-semibold">City</label><select id="city" className="field" value={value.city} onChange={(e) => { onChange({ city: e.target.value as City, address: '', lat: undefined, lng: undefined }); setLocating('idle'); }}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></div>
      <div>
        <label htmlFor="address" className="mb-1.5 block font-semibold">Delivery address</label>
        <input id="address" className="field" required minLength={3} maxLength={300} autoComplete="street-address" value={value.address} placeholder="Flat, street and area" onChange={(e) => onChange({ address: e.target.value })} />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {'geolocation' in navigator && <Button tone="outline" size="sm" busy={locating === 'busy'} onClick={locate}><Crosshair className="size-4" aria-hidden />Use my location for delivery times</Button>}
          <p className="text-sm text-soft" role="status">{{ idle: 'Without it, times are measured from the city centre.', busy: 'Finding you', done: 'Location set. Save to use it.', failed: 'Could not get your location. Times will use the city centre.' }[locating]}</p>
        </div>
      </div>
    </div>
  );
}

export function BudgetField({ value, onChange }: { value: string; onChange: Change }) {
  return (
    <div>
      <label htmlFor="budget" className="mb-1.5 block font-semibold">Usual budget per order</label>
      <div className="relative max-w-xs"><span aria-hidden className="absolute top-1/2 left-4 -translate-y-1/2 text-soft">₹</span><input id="budget" className="field pl-8" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={value} placeholder="No limit" onChange={(e) => onChange({ budget: e.target.value.replace(/\D/g, '') })} /></div>
      <div className="mt-2 flex flex-wrap gap-2">{['200', '300', '500', '1000'].map((b) => <Chip key={b} active={value === b} onClick={() => onChange({ budget: value === b ? '' : b })}>₹{b}</Chip>)}</div>
    </div>
  );
}
