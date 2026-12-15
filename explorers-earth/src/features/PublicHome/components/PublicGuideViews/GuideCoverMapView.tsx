import { Fragment, memo, useMemo, useEffect, useState, useCallback, useRef } from "react";
import { Map, AdvancedMarker, Pin, useMap, MapCameraChangedEvent } from "@vis.gl/react-google-maps";
import { withGoogleMapsProvider } from "../../../../components/GoogleMapsProvider";
import { guideStops } from "../../utils/guideStops";
import { useMapsUsable } from "../useMapsUsable";

interface GuideCoverMapViewProps {
  sections: any[];
  isVisible: boolean;
}

// Component to handle map camera updates (only on initial load)
// Uses fitBounds for accurate fitting of all places with padding
const MapCameraController = memo(({ 
  targetCenter, 
  targetZoom,
  bounds,
  shouldUpdate
}: { 
  targetCenter: { lat: number; lng: number } | null; 
  targetZoom: number;
  bounds: google.maps.LatLngBounds | null;
  shouldUpdate: boolean;
}) => {
  const map = useMap();
  const hasUpdatedRef = useRef(false);

  useEffect(() => {
    if (!map || !shouldUpdate || hasUpdatedRef.current) return;

    if (bounds) {
      // Use fitBounds for accurate fitting with padding
      // Padding ensures places are not at the edge of the map
      map.fitBounds(bounds, {
        top: 50,    // Padding in pixels
        right: 50,
        bottom: 50,
        left: 50,
      });
      hasUpdatedRef.current = true;
    } else if (targetCenter) {
      // Fallback to center/zoom if no bounds
      map.moveCamera({
        center: targetCenter,
        zoom: targetZoom,
      });
      hasUpdatedRef.current = true;
    }
  }, [map, targetCenter, targetZoom, bounds, shouldUpdate]);

  // Reset when shouldUpdate changes
  useEffect(() => {
    if (!shouldUpdate) {
      hasUpdatedRef.current = false;
    }
  }, [shouldUpdate]);

  return null;
});

MapCameraController.displayName = "MapCameraController";

// Component to render polyline connecting all places
const PolylineRenderer = memo(({ 
  path, 
  polylineRef 
}: { 
  path: google.maps.LatLng[]; 
  polylineRef: React.MutableRefObject<google.maps.Polyline | null>;
}) => {
  const map = useMap();

  useEffect(() => {
    if (!map || path.length < 2) return;

    // Remove existing polyline
    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    // Create new polyline connecting all places in itinerary order
    const polyline = new google.maps.Polyline({
      path: path,
      geodesic: true, // Follows Earth's curvature for long distances
      strokeColor: "#3B82F6",
      strokeOpacity: 0.8,
      strokeWeight: 4,
      icons: [
        {
          icon: {
            path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
            scale: 5,
            strokeColor: "#FFFFFF",
            strokeWeight: 2,
            fillColor: "#3B82F6",
            fillOpacity: 1,
          },
          offset: '50%',
          repeat: '100px', // Arrows every 100px
        },
      ],
    });

    polyline.setMap(map);
    polylineRef.current = polyline;

    // Cleanup
    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, path, polylineRef]);

  return null;
});

PolylineRenderer.displayName = "PolylineRenderer";

const GuideCoverMapView = memo(({ sections, isVisible }: GuideCoverMapViewProps) => {
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number }>({ lat: 20.5937, lng: 78.9629 });
  const [mapZoom, setMapZoom] = useState<number>(4);
  const [targetCenter, setTargetCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [targetZoom, setTargetZoom] = useState<number>(4);
  const [targetBounds, setTargetBounds] = useState<google.maps.LatLngBounds | null>(null);
  const [activeMarker, setActiveMarker] = useState<number | null>(null);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const polylineRef = useRef<google.maps.Polyline | null>(null);

  const placesWithCoords = useMemo(() => guideStops(sections).map(({id, day, lat, lng, place}, index, all) => ({
    id, lat, lng, dayNumber: day, index, isFirst: index === 0, isLast: index === all.length - 1,
    name: place.name || place.formatted_address || "Place",
  })), [sections]);

  // Calculate optimal map bounds using Google Maps LatLngBounds for accurate fitting
  const calculateBoundsAndZoom = useMemo(() => {
    if (placesWithCoords.length === 0) {
      return { center: { lat: 20.5937, lng: 78.9629 }, zoom: 4, bounds: null };
    }

    if (placesWithCoords.length === 1) {
      // Single place - center on it with appropriate zoom
      return { 
        center: placesWithCoords[0], 
        zoom: 14, // Good zoom level for single place
        bounds: null 
      };
    }

    // Use Google Maps LatLngBounds to calculate proper bounds
    const bounds = new google.maps.LatLngBounds();
    
    // Extend bounds to include all places
    placesWithCoords.forEach(place => {
      bounds.extend(new google.maps.LatLng(place.lat, place.lng));
    });

    // Get center from bounds
    const center = bounds.getCenter();
    const centerLat = center.lat();
    const centerLng = center.lng();

    // Calculate spread for zoom estimation
    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    const latDiff = ne.lat() - sw.lat();
    const lngDiff = ne.lng() - sw.lng();
    const maxDiff = Math.max(latDiff, lngDiff);

    // Estimate zoom level based on spread (will be refined by fitBounds)
    let estimatedZoom = 4;
    if (maxDiff > 50) estimatedZoom = 2;      // Very large spread (multiple countries)
    else if (maxDiff > 20) estimatedZoom = 3; // Large spread (country level)
    else if (maxDiff > 10) estimatedZoom = 4;  // Medium-large spread (country/region)
    else if (maxDiff > 5) estimatedZoom = 5;   // Medium spread (state level)
    else if (maxDiff > 2) estimatedZoom = 6;   // Small-medium spread (state level)
    else if (maxDiff > 1) estimatedZoom = 7;   // Small spread (state/city level)
    else if (maxDiff > 0.5) estimatedZoom = 8;  // Very small spread (city level)
    else if (maxDiff > 0.2) estimatedZoom = 9;  // Tiny spread
    else estimatedZoom = 10;                    // Very close places

    return { 
      center: { lat: centerLat, lng: centerLng }, 
      zoom: estimatedZoom,
      bounds: bounds 
    };
  }, [placesWithCoords]);

  // Update map center, zoom, and bounds when places change (only on initial load)
  useEffect(() => {
    if (placesWithCoords.length > 0 && isVisible && isInitialLoad) {
      const { center, zoom, bounds } = calculateBoundsAndZoom;
      setTargetCenter(center);
      setTargetZoom(zoom);
      setTargetBounds(bounds);
      setMapCenter(center);
      setMapZoom(zoom);
      setIsInitialLoad(false);
    }
  }, [placesWithCoords, calculateBoundsAndZoom, isVisible, isInitialLoad]);

  // Reset initial load flag when map view is toggled
  useEffect(() => {
    if (isVisible) {
      setIsInitialLoad(true);
    }
  }, [isVisible]);

  // Handle camera changes (user interaction)
  const handleCameraChanged = useCallback((ev: MapCameraChangedEvent) => {
    if (ev.detail?.center) {
      setMapCenter({
        lat: ev.detail.center.lat,
        lng: ev.detail.center.lng,
      });
      if (ev.detail.zoom !== undefined) {
        setMapZoom(ev.detail.zoom);
      }
    }
  }, []);

  // Create polyline path from all places in exact sequence. The isVisible gate
  // lives inside the memo so google.maps is only touched when the map renders.
  const polylinePath = useMemo(() => {
    if (!isVisible || placesWithCoords.length < 2) return [];
    return placesWithCoords.map(p => new google.maps.LatLng(p.lat, p.lng));
  }, [isVisible, placesWithCoords]);

  // Don't render if no places or not visible
  if (!isVisible || placesWithCoords.length === 0) {
    return null;
  }

  return (
    <div className="absolute inset-0 w-full h-full z-[5] pointer-events-auto" style={{ touchAction: 'none' }}>
      <Map
        defaultCenter={mapCenter}
        center={mapCenter}
        zoom={mapZoom}
        onCameraChanged={handleCameraChanged}
        mapId="guideCoverMap"
        style={{ width: "100%", height: "100%", pointerEvents: "auto" }}
        gestureHandling="greedy"
        zoomControl={true}
        scrollwheel={true}
        disableDefaultUI={false}
        mapTypeControl={false}
        fullscreenControl={false}
        streetViewControl={false}
        clickableIcons={false}
        draggable={true}
      >
        <MapCameraController 
          targetCenter={targetCenter} 
          targetZoom={targetZoom}
          bounds={targetBounds}
          shouldUpdate={isInitialLoad} 
        />
        
        {/* Polyline connecting all places in itinerary order */}
        {polylinePath.length > 1 && (
          <PolylineRenderer path={polylinePath} polylineRef={polylineRef} />
        )}

        {/* Markers for each place */}
        {placesWithCoords.map((place) => {
          const selected = activeMarker === place.index;
          const position = { lat: place.lat, lng: place.lng };
          const color = place.isFirst ? "#EF4444" : place.isLast ? "#10B981" : "#3B82F6";
          return (
            <Fragment key={place.id}>
              <AdvancedMarker
                position={position}
                title={place.name}
                zIndex={selected ? 1000 : undefined}
                onClick={() => setActiveMarker(selected ? null : place.index)}
              >
                <Pin background={color} borderColor={selected ? "#FBBF24" : color} glyphColor="white">
                  <span className="text-xs font-bold text-white">{place.index + 1}</span>
                </Pin>
              </AdvancedMarker>
              {selected && (
                <AdvancedMarker position={position} zIndex={1001} clickable={false}>
                  <div className="pointer-events-none mb-12 flex flex-col items-center gap-1 whitespace-nowrap rounded-xl border-2 border-blue-400/60 bg-gray-900 px-4 py-2.5 text-white shadow-2xl">
                    <span className="text-xs font-bold text-blue-300">Day {place.dayNumber} &bull; #{place.index + 1}</span>
                    <span className="text-base font-bold">{place.name}</span>
                  </div>
                </AdvancedMarker>
              )}
            </Fragment>
          );
        })}
      </Map>
    </div>
  );
});

GuideCoverMapView.displayName = "GuideCoverMapView";

export default withGoogleMapsProvider(function GuideCoverMap(props: GuideCoverMapViewProps) {
  const ready = useMapsUsable();
  return ready && props.isVisible ? <GuideCoverMapView {...props} /> : null;
});
