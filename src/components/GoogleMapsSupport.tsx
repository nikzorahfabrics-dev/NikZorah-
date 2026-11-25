/// <reference types="google.maps" />
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { MapPin, Loader2 } from 'lucide-react';
import { useApp } from '../contexts/AppContext';

function checkQuotaError(err: unknown) {
  const msg = String(err || '');
  if (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('429')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

interface AddressAutocompleteInnerProps {
  onSelectAddress: (parsed: { address: string; city: string; postalCode: string }) => void;
}

const AddressAutocompleteInner: React.FC<AddressAutocompleteInnerProps> = ({ onSelectAddress }) => {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState('');
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  useEffect(() => {
    if (!placesLib) return;
    const trimmed = queryText.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }

    const timer = window.setTimeout(() => {
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
      }
      setLoading(true);
      placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ['pk'],
      })
        .then((res) => {
          setSuggestions(res?.suggestions || []);
        })
        .catch((err: unknown) => {
          checkQuotaError(err);
          setSuggestions([]);
        })
        .finally(() => setLoading(false));
    }, 260);

    return () => window.clearTimeout(timer);
  }, [placesLib, queryText]);

  const handleSelect = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['formattedAddress', 'addressComponents', 'location'],
        });

        const components = place.addressComponents || [];
        const locality =
          components.find((c) => c.types.includes('locality'))?.longText ||
          components.find((c) => c.types.includes('administrative_area_level_2'))?.longText ||
          '';
        const postal =
          components.find((c) => c.types.includes('postal_code'))?.longText || '';

        onSelectAddress({
          address: place.formattedAddress || suggestion.placePrediction.text.text,
          city: locality,
          postalCode: postal,
        });

        setQueryText('');
        setSuggestions([]);
        sessionTokenRef.current = null;
      } catch (err) {
        checkQuotaError(err);
      }
    },
    [onSelectAddress]
  );

  return (
    <div className="relative space-y-1">
      <div className="relative">
        <MapPin className="w-3.5 h-3.5 absolute start-3 top-3 text-[#3B5BDB]" />
        <input
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          placeholder="Search Pakistan street, sector, or area (Google Places Autocomplete)"
          className="w-full ps-9 pe-8 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#1A222B]"
        />
        {loading && (
          <Loader2 className="w-3.5 h-3.5 animate-spin absolute end-3 top-3 text-[#64748B]" />
        )}
      </div>

      {suggestions.length > 0 && (
        <ul className="absolute z-30 w-full max-h-56 overflow-y-auto rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] shadow-lg divide-y divide-[#E5E7EB] dark:divide-[#26313E]">
          {suggestions.map((s, idx) => (
            <li key={idx}>
              <button
                type="button"
                onClick={() => handleSelect(s)}
                className="w-full text-start px-3 py-2 text-xs hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B] transition-colors"
              >
                {s.placePrediction?.text.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const CheckoutAddressAutocomplete: React.FC<{
  onSelectAddress: (parsed: { address: string; city: string; postalCode: string }) => void;
}> = ({ onSelectAddress }) => {
  const { mapsApiKey, mapsQuotaExceeded, language } = useApp();
  if (!mapsApiKey || mapsQuotaExceeded) return null;

  return (
    <APIProvider
      apiKey={mapsApiKey}
      libraries={['places']}
      language={language === 'ur' ? 'ur' : 'en'}
      region="PK"
    >
      <AddressAutocompleteInner onSelectAddress={onSelectAddress} />
    </APIProvider>
  );
};

const DISPATCH_HUBS = [
  { name: 'Lahore Dispatch Hub', city: 'Lahore', lat: 31.5204, lng: 74.3587, note: 'TCS Express Nationwide Dispatch Corridor' },
  { name: 'Karachi Dispatch Hub', city: 'Karachi', lat: 24.8607, lng: 67.0011, note: 'Southern Pakistan Delivery Corridor' },
  { name: 'Islamabad / Rawalpindi Hub', city: 'Islamabad', lat: 33.6844, lng: 73.0479, note: 'Capital & Northern Delivery Corridor' },
  { name: 'Faisalabad Textile Corridor', city: 'Faisalabad', lat: 31.4504, lng: 73.135, note: 'Textile Mill Dispatch Hub' },
  { name: 'Multan Regional Hub', city: 'Multan', lat: 30.1575, lng: 71.5249, note: 'South Punjab Delivery Corridor' },
  { name: 'Peshawar Regional Hub', city: 'Peshawar', lat: 34.0151, lng: 71.5249, note: 'KP Delivery Corridor' },
];

const HubMarker: React.FC<{
  hub: (typeof DISPATCH_HUBS)[number];
  selected: boolean;
  onSelect: () => void;
  onClose: () => void;
}> = ({ hub, selected, onSelect, onClose }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: hub.lat, lng: hub.lng }}
        onClick={onSelect}
        title={hub.name}
      >
        <Pin background="#1E242B" borderColor="#F06A28" glyphColor="#FFFFFF" />
      </AdvancedMarker>
      {selected && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={220}>
          <div className="text-[#1E242B] p-1 space-y-1">
            <p className="font-semibold text-xs">{hub.name}</p>
            <p className="text-[11px] text-[#64748B]">{hub.note}</p>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const NikZorahCoverageMap: React.FC = () => {
  const { mapsApiKey, mapsQuotaExceeded, language } = useApp();
  const [activeCity, setActiveCity] = useState<string | null>(null);

  if (!mapsApiKey || mapsQuotaExceeded) return null;

  return (
    <div className="rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24]">
      <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold">Nationwide Pakistan Delivery Corridors</p>
          <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
            Select a city pin to inspect TCS Express dispatch coverage
          </p>
        </div>
      </div>
      <div className="w-full h-[340px]">
        <APIProvider
          apiKey={mapsApiKey}
          libraries={['marker']}
          language={language === 'ur' ? 'ur' : 'en'}
          region="PK"
        >
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={{ lat: 30.3753, lng: 69.3451 }}
            defaultZoom={5}
            gestureHandling="cooperative"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            {DISPATCH_HUBS.map((hub) => (
              <HubMarker
                key={hub.city}
                hub={hub}
                selected={activeCity === hub.city}
                onSelect={() => setActiveCity(hub.city)}
                onClose={() => setActiveCity(null)}
              />
            ))}
          </GoogleMap>
        </APIProvider>
      </div>
    </div>
  );
};
