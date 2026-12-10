import { useEffect, useId, useState } from 'react';
import { findPlaces, type Place } from '../api/geocode.js';

export interface PlaceValue {
  text: string;
  /** Set once the person picks a suggestion */
  place: Place | null;
}

interface Props {
  label: string;
  value: PlaceValue;
  onChange: (value: PlaceValue) => void;
}

/** A text field that suggests places while typing. */
export function PlaceField({ label, value, onChange }: Props) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [focused, setFocused] = useState(false);
  const id = useId();
  const text = value.text.trim();
  const searching = focused && !value.place && text.length >= 3;

  useEffect(() => {
    setPlaces([]);
    if (!searching) return;
    const abort = new AbortController();
    // Wait for a pause in typing: the public search server asks to be used sparingly.
    const timer = setTimeout(() => {
      findPlaces(text, abort.signal).then(setPlaces, () => {}); // submitting the form reports a failure
    }, 400);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [searching, text]);

  return (
    <div className="place-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={value.text}
        onChange={(e) => onChange({ text: e.target.value, place: null })}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="City or address"
        autoComplete="off"
      />
      {places.length > 0 && (
        <div className="suggestions">
          {places.map((place) => (
            // Pressing must not move focus out of the field, or the list would close before the click.
            <button
              type="button"
              key={place.at.join()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChange({ text: place.label, place })}
            >
              {place.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
