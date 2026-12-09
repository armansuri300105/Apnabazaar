import { useState, useEffect, useContext } from "react";
import { CiLocationOn } from "react-icons/ci";
import { CartProductContext } from "../../services/context";

const SESSION_CITY_KEY = "apnabazaar_user_city";

const LocationFetcher = () => {
  const [city, setCity] = useState(() => sessionStorage.getItem(SESSION_CITY_KEY) || null);
  const [permission, setPermission] = useState(() =>
    sessionStorage.getItem(SESSION_CITY_KEY) ? "granted" : "prompt"
  );
  const [error, setError] = useState("");
  const { setUserLocation } = useContext(CartProductContext);

  const reverseGeocode = async (lat, lon) => {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`
      );
      const data = await res.json();
      return data?.address?.city || data?.address?.town || data?.address?.village || "";
    } catch {
      return "";
    }
  };

  useEffect(() => {
    const cachedCity = sessionStorage.getItem(SESSION_CITY_KEY);
    if (cachedCity) {
      setUserLocation(cachedCity);
      return;
    }

    if (!navigator.geolocation) {
      setError("Geolocation not supported by your browser.");
      setPermission("denied");
      return;
    }

    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (cancelled) return;
        setPermission("granted");
        const detectedCity = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
        if (cancelled) return;
        if (detectedCity) {
          sessionStorage.setItem(SESSION_CITY_KEY, detectedCity);
          setCity(detectedCity);
          setUserLocation(detectedCity);
        }
      },
      (err) => {
        if (cancelled) return;
        setError(err.message);
        setPermission("denied");
      }
    );

    return () => {
      cancelled = true;
    };
  }, [setUserLocation]);

  return (
    <div>
      {permission === "denied" && <div />}
      {city ? (
        <p className="flex gap-[3px] items-center">
          <CiLocationOn />
          <strong className="text-blue-600">{city}</strong>
        </p>
      ) : permission !== "denied" ? (
        <p>Requesting location...</p>
      ) : (
        <div />
      )}
      {error && <p style={{ color: "red" }}>{error}</p>}
    </div>
  );
};

export default LocationFetcher;
