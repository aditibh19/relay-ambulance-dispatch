import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
export function FleetMap({ data, onPick }) {
  const host = useRef(),
    map = useRef(),
    layer = useRef(),
    fitted = useRef(false),
    pick = useRef(onPick);
  const [tileError, setTileError] = useState(false);
  pick.current = onPick;
  useEffect(() => {
    map.current = L.map(host.current, { fadeAnimation: false }).setView([28.573, 77.344], 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    })
      .on("tileerror", () => setTileError(true))
      .addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.on("click", (e) => pick.current?.(e.latlng));
    return () => map.current.remove();
  }, []);
  useEffect(() => {
    const group = layer.current.clearLayers(),
      bounds = [];
    function mark(obj, kind, label, symbol) {
      const ll = [obj.lat, obj.lng];
      bounds.push(ll);
      const icon = L.divIcon({
        className: "marker " + kind,
        html: symbol,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const popup = document.createElement("span");
      popup.textContent = label;
      L.marker(ll, { icon, title: label }).addTo(group).bindPopup(popup);
    }
    data.hospitals.forEach((h) =>
      mark(h, "hospital", h.name + " · " + h.beds + " open beds", "H"),
    );
    data.units.forEach((u) =>
      mark(
        u,
        u.online ? "unit" : "offline",
        u.id + (u.online ? "" : " · last known position"),
        "+",
      ),
    );
    data.cases
      .filter((c) => ["queued", "assigned", "transporting"].includes(c.status))
      .forEach((c) => mark(c, "incident", c.label, "!"));
    if (bounds.length && !fitted.current) {
      map.current.fitBounds(bounds, { padding: [42, 42], maxZoom: 14 });
      fitted.current = true;
    }
  }, [data]);
  return (
    <>
      <div className="map" ref={host} aria-label="Fleet and hospital map" />
      {tileError && (
        <small>
          Base map tiles are unavailable. Live position markers remain visible.
        </small>
      )}
    </>
  );
}
