import {
  Clipboard,
  effect,
  Image,
  Scroll,
  signal,
  Storage,
  Text,
  View,
} from "nsh";
import { Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import {
  getQuickLinkBackgroundIndex,
  OFFLINE_NEW_TAB_BACKGROUNDS,
} from "../../../src/shared/quick-links-backgrounds";
import forestLake from "../assets/forest-lake.webp";
import mountainLake from "../assets/tranquil-mountain-lake.webp";
import { StyledSwitch } from "./components";
import {
  addCustomQuickLink,
  clockScaleOf,
  forecastDayLimit,
  formatClock,
  formatDate,
  newTabFont,
  removeCustomQuickLink,
  weatherFontSize,
  weatherTemp,
  zoneDayLabel,
  zoneDifferenceLabel,
  zoneOffsetLabel,
  zoneTime,
} from "./helpers";
import {
  bookmarks,
  customQuickLinks,
  newTabAmPmOnly,
  newTabClockPosition,
  newTabClockVerticalPosition,
  newTabClockWeight,
  newTabDateFormat,
  newTabForecastDays,
  newTabGreeting,
  newTabHideClock,
  newTabHideDate,
  newTabIconSize,
  newTabLinksPerRow,
  newTabMonoDigits,
  newTabPhotoBlur,
  newTabPhotoDim,
  newTabPrimaryTz,
  newTabSeconds,
  newTabShowAmPm,
  newTabShowDifferences,
  newTabShowLabels,
  newTabShowMostVisited,
  newTabShowOffsets,
  newTabVerticalPosition,
  newTabWeatherEnabled,
  newTabWeatherPosition,
  newTabWeatherProvider,
  newTabWeatherSize,
  newTabWeatherUnits,
  openWeatherKey,
  persist,
  setNewTabHideClock,
  setNewTabHideDate,
  setNewTabPhotoBlur,
  setNewTabPhotoDim,
  setNewTabSeconds,
  setNewTabShowLabels,
  theme,
  worldClocks,
} from "./state";
import { chromeSurface, newTabBackground, newTabGlow, pal } from "./theme";
import type {
  Bookmark,
  CustomQuickLink,
  HistoryEntry,
  WeatherCity,
} from "./types";
import {
  WEATHER_CITIES,
  WORLD_CLOCK_OPTIONS,
  manualZoneOffset,
  weatherGlyph,
} from "./util";

const offlinePhotos = [forestLake, mountainLake];

export function NewTabView(props: {
  headerInset?: number;
  onSettings: () => void;
  bookmarks: Bookmark[];
  recent: HistoryEntry[];
  /** Host -> favicon URL, gathered from open tabs; tiles fall back to a
   *  monogram when their host has none yet. */
  favicons?: Record<string, string>;
  onOpen: (url: string) => void;
  onOpenNewTab: (url: string) => void;
}) {
  const now = signal(new Date());
  effect(() => {
    void Promise.all([
      Storage.getItem("surffish.newtab.hideclock"),
      Storage.getItem("surffish.newtab.hidedate"),
      Storage.getItem("surffish.newtab.seconds"),
      Storage.getItem("surffish.newtab.clockposition"),
      Storage.getItem("surffish.newtab.clockweight"),
      Storage.getItem("surffish.newtab.greeting"),
      Storage.getItem("surffish.newtab.primarytz"),
      Storage.getItem("surffish.newtab.showoffsets"),
      Storage.getItem("surffish.newtab.showlabels"),
      Storage.getItem("surffish.newtab.showmostvisited"),
      Storage.getItem("surffish.newtab.iconsize"),
      Storage.getItem("surffish.newtab.linksperrow"),
      Storage.getItem("surffish.newtab.verticalposition"),
      Storage.getItem("surffish.newtab.clockverticalposition"),
      Storage.getItem("surffish.newtab.dateformat"),
      Storage.getItem("surffish.newtab.ampmonly"),
      Storage.getItem("surffish.newtab.mono"),
      Storage.getItem("surffish.newtab.customlinks"),
      Storage.getItem("surffish.newtab.photodim"),
      Storage.getItem("surffish.newtab.photoblur"),
      Storage.getItem("surffish.newtab.weatherenabled"),
      Storage.getItem("surffish.newtab.weatherunits"),
      Storage.getItem("surffish.newtab.worldclocks"),
      Storage.getItem("surffish.newtab.showampm"),
      Storage.getItem("surffish.newtab.weatherprovider"),
      Storage.getItem("surffish.newtab.forecastdays"),
      Storage.getItem("surffish.newtab.showdifferences"),
      Storage.getItem("surffish.newtab.weatherposition"),
      Storage.getItem("surffish.newtab.weathersize"),
    ]).then(
      ([
        clock,
        date,
        seconds,
        position,
        weight,
        greeting,
        primaryTz,
        showOffsets,
        showLabels,
        showMostVisited,
        iconSize,
        linksPerRow,
        verticalPosition,
        clockVerticalPosition,
        dateFormat,
        amPmOnly,
        monoDigits,
        customLinksRaw,
        photoDimRaw,
        photoBlurRaw,
        weatherEnabledRaw,
        weatherUnitsRaw,
        worldClocksRaw,
        showAmPmRaw,
        weatherProviderRaw,
        forecastDaysRaw,
        showDifferencesRaw,
        weatherPositionRaw,
        weatherSizeRaw,
      ]) => {
        // persist() JSON-encodes, so stored booleans/numbers/enums
        // arrive quoted ("true", "37"); decode before comparing.
        const parse = <T,>(raw: string | null, fallback: T): T => {
          if (raw === null) return fallback;
          try {
            return JSON.parse(raw) as T;
          } catch {
            return fallback;
          }
        };
        const dWeatherPosition = parse<string>(weatherPositionRaw, "");
        if (dWeatherPosition === "below" || dWeatherPosition === "corner")
          newTabWeatherPosition.set(dWeatherPosition);
        const dWeatherSize = parse<string>(weatherSizeRaw, "");
        if (
          dWeatherSize === "small" ||
          dWeatherSize === "normal" ||
          dWeatherSize === "large"
        )
          newTabWeatherSize.set(dWeatherSize);
        const parsedDays = parse<number>(forecastDaysRaw, 0);
        if ([2, 4, 5, 7].includes(parsedDays))
          newTabForecastDays.set(parsedDays);
        newTabShowDifferences.set(parse(showDifferencesRaw, false));
        newTabShowAmPm.set(parse(showAmPmRaw, true));
        const dProvider = parse<string>(weatherProviderRaw, "");
        if (
          dProvider === "open-meteo" ||
          dProvider === "metnorway" ||
          dProvider === "wttrin" ||
          dProvider === "open-weather"
        )
          newTabWeatherProvider.set(dProvider);
        newTabHideClock.set(parse(clock, false));
        newTabHideDate.set(parse(date, false));
        newTabSeconds.set(parse(seconds, false));
        const dPosition = parse<string>(position, "");
        if (
          dPosition === "left" ||
          dPosition === "right" ||
          dPosition === "center"
        )
          newTabClockPosition.set(dPosition);
        const dWeight = parse<string>(weight, "");
        if (dWeight === "200" || dWeight === "400" || dWeight === "600")
          newTabClockWeight.set(dWeight);
        newTabGreeting.set(parse(greeting, false));
        const dDateFormat = parse<string>(dateFormat, "");
        if (
          dDateFormat === "long" ||
          dDateFormat === "short" ||
          dDateFormat === "numeric" ||
          dDateFormat === "iso"
        )
          newTabDateFormat.set(dDateFormat);
        newTabWeatherEnabled.set(parse(weatherEnabledRaw, true));
        try {
          const parsed = JSON.parse(worldClocksRaw ?? "null") as unknown;
          if (
            Array.isArray(parsed) &&
            parsed.every(
              (zone) =>
                typeof zone === "object" &&
                zone !== null &&
                typeof (zone as { name?: unknown }).name === "string" &&
                typeof (zone as { tz?: unknown }).tz === "string",
            )
          ) {
            worldClocks.set(
              parsed.slice(0, 8) as { name: string; tz: string }[],
            );
          }
        } catch {
          // Nothing stored yet: the three defaults stand.
        }
        const dUnits = parse<string>(weatherUnitsRaw, "");
        if (dUnits === "c" || dUnits === "f") newTabWeatherUnits.set(dUnits);
        newTabAmPmOnly.set(parse(amPmOnly, false));
        newTabMonoDigits.set(parse(monoDigits, true));
        let savedLinks: CustomQuickLink[] = [];
        try {
          const parsed: unknown = customLinksRaw
            ? JSON.parse(customLinksRaw)
            : [];
          if (Array.isArray(parsed)) savedLinks = parsed;
        } catch {
          savedLinks = [];
        }
        customQuickLinks.set(
          savedLinks.filter(
            (link) => typeof link.url === "string" && link.url.length > 0,
          ),
        );
        const parsedDim = parse<number>(photoDimRaw, 0);
        if (parsedDim >= 0 && parsedDim <= 0.7) newTabPhotoDim.set(parsedDim);
        const parsedBlur = parse<number>(photoBlurRaw, 0);
        if (parsedBlur >= 0 && parsedBlur <= 12)
          newTabPhotoBlur.set(parsedBlur);
        const dPrimaryTz = parse<string>(primaryTz, "local");
        if (
          dPrimaryTz === "local" ||
          worldClocks().some((zone) => zone.tz === dPrimaryTz)
        )
          newTabPrimaryTz.set(dPrimaryTz);
        newTabShowOffsets.set(parse(showOffsets, false));
        newTabShowLabels.set(parse(showLabels, false));
        newTabShowMostVisited.set(parse(showMostVisited, true));
        const parsedSize = parse<number>(iconSize, 0);
        if ([28, 36, 44, 52].includes(parsedSize))
          newTabIconSize.set(parsedSize);
        const parsedLinks = parse<number>(linksPerRow, 0);
        if ([3, 4, 6, 8, 12].includes(parsedLinks))
          newTabLinksPerRow.set(parsedLinks);
        const legacyPosition: Record<string, number> = {
          top: 0,
          center: 50,
          bottom: 100,
        };
        const parsedPosition = parse<number | string>(verticalPosition, "");
        if (
          typeof parsedPosition === "number" &&
          Number.isFinite(parsedPosition)
        )
          newTabVerticalPosition.set(
            Math.min(100, Math.max(0, parsedPosition)),
          );
        else if (
          typeof parsedPosition === "string" &&
          parsedPosition in legacyPosition
        )
          newTabVerticalPosition.set(legacyPosition[parsedPosition]!);
        const parsedClockPosition = parse<number | string>(
          clockVerticalPosition,
          25,
        );
        if (
          typeof parsedClockPosition === "number" &&
          Number.isFinite(parsedClockPosition)
        )
          newTabClockVerticalPosition.set(
            Math.min(100, Math.max(0, parsedClockPosition)),
          );
      },
    );
  });
  // Discovered Wikimedia Commons photos, cached in Storage. The bundled
  // offline photos always render first; a cached discovery extends the
  // 15-minute rotation, and a fresh discovery runs at most hourly.
  const remotePhotos = signal<
    {
      id: string;
      url: string;
      title: string;
      creator?: string;
      licenseName?: string;
    }[]
  >([]);
  // Manual refreshes bump this; the discovery effect re-runs and skips
  // the hourly throttle when forced.
  const photoRefreshNonce = signal(0);
  const discoverPhotos = (force: boolean) => {
    void Storage.getItem("surffish.newtab.photos").then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as {
          at?: number;
          photos?: {
            id: string;
            url: string;
            title: string;
            creator?: string;
            licenseName?: string;
          }[];
        };
        if (Array.isArray(parsed.photos)) {
          remotePhotos.set(
            parsed.photos.filter(
              (photo) =>
                typeof photo.id === "string" &&
                typeof photo.url === "string" &&
                /^https:\/\/upload\.wikimedia\.org\//.test(photo.url) &&
                /\.(?:jpe?g|png|webp)$/i.test(photo.url),
            ),
          );
        }
      } catch {
        // Corrupt cache: keep the offline photos.
      }
    });
    void Storage.getItem("surffish.newtab.photos.at").then((raw) => {
      const last = Number(raw);
      if (!force && Number.isFinite(last) && Date.now() - last < 3_600_000)
        return;
      void Storage.setItem(
        "surffish.newtab.photos.at",
        String(Date.now()),
      ).catch(() => undefined);
      void fetch(
        "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=filetype:bitmap%20landscape&gsrlimit=12&gsrnamespace=6&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=1920&origin=*",
      )
        .then((response) => response.json())
        .then(
          (data: {
            query?: {
              pages?: Record<
                string,
                {
                  title: string;
                  imageinfo?: {
                    thumburl?: string;
                    extmetadata?: Record<
                      string,
                      { value?: string } | undefined
                    >;
                  }[];
                }
              >;
            };
          }) => {
            const discovered: {
              id: string;
              url: string;
              title: string;
              creator?: string;
              licenseName?: string;
            }[] = [];
            for (const page of Object.values(data.query?.pages ?? {})) {
              const info = page.imageinfo?.[0];
              const url = info?.thumburl ?? "";
              // Only photos with a stated licence are eligible — the
              // credit line must be honest.
              const license =
                info?.extmetadata?.LicenseShortName?.value?.trim();
              if (
                !license ||
                !/^https:\/\/upload\.wikimedia\.org\//.test(url) ||
                !/\.(?:jpe?g|png|webp)$/i.test(url)
              )
                continue;
              const artist = info?.extmetadata?.Artist?.value
                ?.replace(/<[^>]*>/g, "")
                .trim();
              discovered.push({
                id: `wikimedia-${encodeURIComponent(page.title)}`,
                url,
                title: page.title.replace(/^File:/, "").replace(/\.[^.]+$/, ""),
                creator: artist || "Wikimedia Commons",
                licenseName: license,
              });
            }
            if (discovered.length > 0) {
              remotePhotos.set(discovered);
              void Storage.setItem(
                "surffish.newtab.photos",
                JSON.stringify({ at: Date.now(), photos: discovered }),
              ).catch(() => undefined);
            }
          },
        )
        .catch(() => undefined);
    });
  };
  effect(() => {
    discoverPhotos(photoRefreshNonce() > 0);
  });
  // "Next photo" steps through the rotation without waiting for the
  // time-based cycle; session-only.
  const photoOffset = signal(0);
  const photoIndex = () => {
    const total = offlinePhotos.length + remotePhotos().length;
    if (total === 0) return 0;
    const base = getQuickLinkBackgroundIndex(now().getTime(), total);
    return (base + photoOffset()) % total;
  };
  const photoCredit = () => {
    const index = photoIndex();
    if (index < offlinePhotos.length)
      return OFFLINE_NEW_TAB_BACKGROUNDS[index]!;
    const remote = remotePhotos()[index - offlinePhotos.length]!;
    return {
      id: remote.id,
      title: remote.title,
      creator: remote.creator ?? "Wikimedia Commons",
      licenseName: remote.licenseName ?? "CC",
      licenseUrl: "https://creativecommons.org/licenses/",
      sourceUrl: "https://commons.wikimedia.org/",
    } as (typeof OFFLINE_NEW_TAB_BACKGROUNDS)[number];
  };
  const photoSrc = () => {
    const index = photoIndex();
    return index < offlinePhotos.length
      ? offlinePhotos[index]!
      : remotePhotos()[index - offlinePhotos.length]!.url;
  };
  effect(() => {
    // Seconds shown: tick every second; otherwise once a minute.
    const timer = setInterval(
      () => now.set(new Date()),
      newTabSeconds() ? 1_000 : 60_000,
    );
    return () => clearInterval(timer);
  });
  const newTabCustomizeOpen = signal(false);
  // Keep the clock and shortcuts in document order so a short window can
  // scroll past a long forecast, more time zones or an open city picker.
  const viewportHeight = signal(0);
  const viewportWidth = signal(640);
  const newTabColumnHeight = signal(0);
  const newTabClockHeight = signal(0);
  const hasClock = () =>
    newTabGreeting() ||
    !newTabHideClock() ||
    !newTabHideDate() ||
    worldClocks().length > 0;
  const clockBlock = () => (hasClock() ? newTabClockHeight() + 24 : 0);
  const columnTop = () =>
    Math.max(
      clockBlock(),
      ((viewportHeight() - newTabColumnHeight()) * newTabVerticalPosition()) /
        100,
    );
  const clockTop = () =>
    hasClock()
      ? Math.min(
          columnTop() - clockBlock(),
          (Math.max(0, viewportHeight() - newTabClockHeight()) *
            newTabClockVerticalPosition()) /
            100,
        )
      : 0;
  const tileWidth = () => (newTabShowLabels() ? 92 : newTabIconSize() + 18);
  // Weather: Open-Meteo current conditions for a persisted preset city.
  const city = signal<WeatherCity>(WEATHER_CITIES[0]);
  const weather = signal<{ temp: number; code: number } | null>(null);
  const forecast = signal<
    { day: string; max: number; min: number; code: number; precip?: number }[]
  >([]);
  const weatherFailed = signal(false);
  const cityQuery = signal("");
  const cityResults = signal<WeatherCity[]>([]);
  // The footer keeps weather quiet: the city picker opens only on demand.
  const cityPickerOpen = signal(false);
  const searchCities = (query: string) => {
    cityQuery.set(query);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      cityResults.set([]);
      return;
    }
    void fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=5&language=en&format=json`,
    )
      .then((response) => response.json())
      .then(
        (data: {
          results?: {
            name: string;
            latitude: number;
            longitude: number;
            admin1?: string;
            country?: string;
          }[];
        }) => {
          cityResults.set(
            (data.results ?? []).map((result) => ({
              id: `custom:${result.latitude},${result.longitude}`,
              name: [result.name, result.admin1, result.country]
                .filter(Boolean)
                .join(", "),
              lat: result.latitude,
              lon: result.longitude,
            })),
          );
        },
      )
      .catch(() => cityResults.set([]));
  };
  // Locate the visitor by IP and load that city's weather.
  const locateWeather = () => {
    void fetch("https://ipapi.co/json/")
      .then((response) => response.json())
      .then(
        (data: {
          latitude?: number;
          longitude?: number;
          city?: string;
          country_name?: string;
        }) => {
          if (
            Number.isFinite(data.latitude) &&
            Number.isFinite(data.longitude)
          ) {
            loadWeather({
              id: `geo:${data.latitude},${data.longitude}`,
              name: [data.city, data.country_name].filter(Boolean).join(", "),
              lat: data.latitude!,
              lon: data.longitude!,
            });
          }
        },
      )
      .catch(() => undefined);
  };
  const loadWeather = (target: WeatherCity) => {
    city.set(target);
    cityResults.set([]);
    weatherFailed.set(false);
    const stored = WEATHER_CITIES.some((entry) => entry.id === target.id)
      ? target.id
      : JSON.stringify(target);
    void Storage.setItem("surffish.weather", stored).catch(() => undefined);
    if (newTabWeatherProvider() === "open-weather") {
      if (!openWeatherKey().trim()) {
        // OpenWeather needs a key; do not silently fall back to
        // another provider the user did not pick.
        weatherFailed.set(true);
        return;
      }
      // OpenWeather: current conditions plus a 5-day/3-hour forecast,
      // collapsed to daily max/min.
      const key = encodeURIComponent(openWeatherKey().trim());
      const base = `https://api.openweathermap.org/data/2.5`;
      void fetch(
        `${base}/weather?lat=${target.lat}&lon=${target.lon}&units=metric&appid=${key}`,
      )
        .then((response) => response.json())
        .then(
          (data: {
            main?: { temp: number };
            weather?: { main: string; id: number }[];
          }) => {
            if (data.main && data.weather?.[0]) {
              weather.set({ temp: data.main.temp, code: data.weather[0].id });
            } else {
              weatherFailed.set(true);
            }
          },
        )
        .catch(() => weatherFailed.set(true));
      void fetch(
        `${base}/forecast?lat=${target.lat}&lon=${target.lon}&units=metric&appid=${key}`,
      )
        .then((response) => response.json())
        .then(
          (data: {
            list?: {
              dt: number;
              main: { temp_max: number; temp_min: number };
              weather: { id: number }[];
              pop?: number;
            }[];
          }) => {
            const days = new Map<
              string,
              { max: number; min: number; code: number; precip: number }
            >();
            for (const entry of data.list ?? []) {
              const day = new Date(entry.dt * 1000).toLocaleDateString([], {
                weekday: "short",
              });
              const current = days.get(day);
              if (!current) {
                days.set(day, {
                  max: Math.round(entry.main.temp_max),
                  min: Math.round(entry.main.temp_min),
                  code: entry.weather[0]?.id ?? 0,
                  precip: Math.round((entry.pop ?? 0) * 100),
                });
              } else {
                current.max = Math.max(
                  current.max,
                  Math.round(entry.main.temp_max),
                );
                current.min = Math.min(
                  current.min,
                  Math.round(entry.main.temp_min),
                );
                current.precip = Math.max(
                  current.precip,
                  Math.round((entry.pop ?? 0) * 100),
                );
              }
            }
            forecast.set(
              [...days.entries()]
                .slice(0, forecastDayLimit())
                .map(([day, values]) => ({
                  day,
                  max: values.max,
                  min: values.min,
                  code: values.code,
                  precip: values.precip,
                })),
            );
          },
        )
        .catch(() => undefined);
      return;
    }
    if (newTabWeatherProvider() === "metnorway") {
      // Yr's compact forecast: hourly timeseries, symbols mapped into
      // the WMO codes the glyph/condition helpers already understand.
      const metCode = (symbol: string): number =>
        symbol.includes("clearsky")
          ? 0
          : symbol.includes("partlycloudy")
            ? 2
            : symbol.includes("cloudy")
              ? 3
              : symbol.includes("thunder")
                ? 95
                : symbol.includes("snow")
                  ? 71
                  : symbol.includes("fog")
                    ? 45
                    : symbol.includes("rain") || symbol.includes("sleet")
                      ? 61
                      : 3;
      void fetch(
        `https://api.met.no/weatherapi/locationforecast/2.0/compact.json?lat=${target.lat}&lon=${target.lon}`,
      )
        .then((response) => response.json())
        .then(
          (data: {
            properties?: {
              timeseries?: {
                time: string;
                data?: {
                  instant?: { details?: { air_temperature?: number } };
                  next_1_hours?: {
                    details?: {
                      symbol_code?: string;
                      precipitation_probability?: number;
                    };
                  };
                  next_6_hours?: {
                    details?: {
                      symbol_code?: string;
                      precipitation_probability?: number;
                    };
                  };
                };
              }[];
            };
          }) => {
            const series = data.properties?.timeseries ?? [];
            const first = series[0];
            const temp = first?.data?.instant?.details?.air_temperature;
            if (temp === undefined) {
              weatherFailed.set(true);
              return;
            }
            weather.set({
              temp,
              code: metCode(
                first?.data?.next_1_hours?.details?.symbol_code ??
                  first?.data?.next_6_hours?.details?.symbol_code ??
                  "cloudy",
              ),
            });
            const days = new Map<
              string,
              { max: number; min: number; code: number; precip: number }
            >();
            for (const entry of series) {
              const day = new Date(entry.time).toLocaleDateString([], {
                weekday: "short",
              });
              if (days.size >= forecastDayLimit() && !days.has(day)) break;
              const t = entry.data?.instant?.details?.air_temperature;
              if (t === undefined) continue;
              const current = days.get(day);
              const chance =
                entry.data?.next_1_hours?.details?.precipitation_probability ??
                entry.data?.next_6_hours?.details?.precipitation_probability ??
                0;
              if (!current) {
                days.set(day, {
                  max: Math.round(t),
                  min: Math.round(t),
                  code: metCode(
                    entry.data?.next_1_hours?.details?.symbol_code ??
                      entry.data?.next_6_hours?.details?.symbol_code ??
                      "cloudy",
                  ),
                  precip: chance,
                });
              } else {
                current.max = Math.max(current.max, Math.round(t));
                current.min = Math.min(current.min, Math.round(t));
                current.precip = Math.max(current.precip, chance);
              }
            }
            forecast.set(
              [...days.entries()].map(([day, values]) => ({
                day,
                ...values,
              })),
            );
          },
        )
        .catch(() => weatherFailed.set(true));
      return;
    }
    if (newTabWeatherProvider() === "wttrin") {
      // wttr.in's JSON: current_condition + daily weather blocks,
      // codes mapped into WMO space like the MET branch.
      const wttrCode = (code: string): number =>
        code === "113"
          ? 0
          : code === "116"
            ? 2
            : code === "122"
              ? 3
              : code === "143" || code === "248" || code === "260"
                ? 45
                : code === "200" || code === "386" || code === "389"
                  ? 95
                  : code.startsWith("3") || code.startsWith("4")
                    ? 71
                    : 61;
      const place = encodeURIComponent(target.name.split(",")[0] ?? "");
      void fetch(`https://wttr.in/${place}?format=j1`)
        .then((response) => response.json())
        .then(
          (data: {
            current_condition?: {
              temp_C?: string;
              weatherCode?: string;
            }[];
            weather?: {
              date: string;
              maxtempC?: string;
              mintempC?: string;
              hourly?: { weatherCode?: string; chanceofrain?: string }[];
            }[];
          }) => {
            const current = data.current_condition?.[0];
            const temp = Number(current?.temp_C);
            if (!Number.isFinite(temp)) {
              weatherFailed.set(true);
              return;
            }
            weather.set({
              temp,
              code: wttrCode(current?.weatherCode ?? "113"),
            });
            forecast.set(
              (data.weather ?? []).slice(0, forecastDayLimit()).map((day) => ({
                day: new Date(`${day.date}T12:00:00`).toLocaleDateString([], {
                  weekday: "short",
                }),
                max: Math.round(Number(day.maxtempC ?? 0)),
                min: Math.round(Number(day.mintempC ?? 0)),
                code: wttrCode(day.hourly?.[0]?.weatherCode ?? "113"),
                precip: Math.max(
                  0,
                  ...(day.hourly ?? []).map((hour) =>
                    Number(hour.chanceofrain ?? 0),
                  ),
                ),
              })),
            );
          },
        )
        .catch(() => weatherFailed.set(true));
      return;
    }
    void fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}&current_weather=true`,
    )
      .then((response) => response.json())
      .then(
        (data: {
          current_weather?: { temperature: number; weathercode: number };
        }) => {
          const current = data.current_weather;
          if (current) {
            weather.set({
              temp: current.temperature,
              code: current.weathercode,
            });
          } else {
            weatherFailed.set(true);
          }
        },
      )
      .catch(() => weatherFailed.set(true));
    void fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=${forecastDayLimit()}&timezone=auto`,
    )
      .then((response) => response.json())
      .then(
        (data: {
          daily?: {
            time?: string[];
            temperature_2m_max?: number[];
            temperature_2m_min?: number[];
            weathercode?: number[];
            precipitation_probability_max?: number[];
          };
        }) => {
          const daily = data.daily;
          if (!daily?.time) return;
          forecast.set(
            daily.time.slice(0, forecastDayLimit()).map((day, index) => ({
              day: new Date(`${day}T12:00:00`).toLocaleDateString([], {
                weekday: "short",
              }),
              max: Math.round(daily.temperature_2m_max?.[index] ?? 0),
              min: Math.round(daily.temperature_2m_min?.[index] ?? 0),
              code: daily.weathercode?.[index] ?? 0,
              precip: daily.precipitation_probability_max?.[index],
            })),
          );
        },
      )
      .catch(() => undefined);
  };
  effect(() => {
    // Read the settings first so changing provider, days or the enable
    // toggle reloads weather on an already-open New Tab page.
    void newTabWeatherProvider();
    void newTabForecastDays();
    void openWeatherKey();
    const enabled = newTabWeatherEnabled();
    void Storage.getItem("surffish.weather").then((raw) => {
      let saved: WeatherCity | undefined = WEATHER_CITIES.find(
        (entry) => entry.id === raw,
      );
      if (!saved && raw) {
        try {
          const parsed = JSON.parse(raw) as WeatherCity;
          if (
            typeof parsed.name === "string" &&
            Number.isFinite(parsed.lat) &&
            Number.isFinite(parsed.lon)
          ) {
            saved = parsed;
          }
        } catch {
          // A preset id or nothing: fall through to the default.
        }
      }
      if (enabled) loadWeather(saved ?? WEATHER_CITIES[0]);
    });
  });
  // Two one-row groups, like Electron: custom tiles + pinned
  // bookmarks under "Pinned", then recent visits under "Most visited".
  // Each group is de-duplicated by host (www. stripped) and capped at
  // one row (`newTabLinksPerRow()`); Most visited is ranked by visit
  // count over `props.recent`, ties by first seen, and never repeats
  // a host already shown under Pinned. Called inside the JSX so the
  // read becomes a binding (a snapshot here would go stale).
  type TileLink = (Bookmark | HistoryEntry) & { pinned?: boolean };
  const pinnedTiles = (): TileLink[] => {
    const seen = new Set<string>();
    const tiles: TileLink[] = [];
    const push = (link: TileLink) => {
      const key = host(link.url);
      if (seen.has(key)) return;
      seen.add(key);
      tiles.push(link);
    };
    for (const link of customQuickLinks()) {
      push({ url: link.url, title: link.title, pinned: true });
    }
    for (const bookmark of props.bookmarks) {
      if (bookmark.pinned) push(bookmark);
    }
    return tiles.slice(0, newTabLinksPerRow());
  };
  const visitedTiles = (): TileLink[] => {
    if (!newTabShowMostVisited()) return [];
    const pinnedHosts = new Set(pinnedTiles().map((link) => host(link.url)));
    // Props arrive as signal accessors during hydration; unwrap if
    // `recent` is the accessor rather than the array itself, and
    // tolerate a not-yet-resolved binding by showing no visits.
    let recent: HistoryEntry[] = [];
    if (Array.isArray(props.recent)) recent = props.recent;
    else if (typeof props.recent === "function") {
      const resolved = (props.recent as unknown as () => HistoryEntry[])();
      if (Array.isArray(resolved)) recent = resolved;
    }
    const byHost = new Map<
      string,
      { link: TileLink; count: number; firstSeen: number }
    >();
    recent.forEach((entry, index) => {
      const key = host(entry.url);
      if (pinnedHosts.has(key)) return;
      const current = byHost.get(key);
      if (current) current.count += 1;
      else byHost.set(key, { link: entry, count: 1, firstSeen: index });
    });
    return [...byHost.values()]
      .sort((a, b) => b.count - a.count || a.firstSeen - b.firstSeen)
      .slice(0, newTabLinksPerRow())
      .map((entry) => entry.link);
  };

  const host = (url: string): string => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  // Stable tint for a host's monogram badge, so repeat visits keep
  // the same colour instead of the accent everywhere.
  const monogramTint = (url: string): string => {
    const tones = [
      "#5b8def",
      "#e07a5f",
      "#81b29a",
      "#d9a441",
      "#9b7ede",
      "#4fa3a5",
      "#c96f9e",
      "#7a9e7e",
    ];
    let hash = 0;
    for (const char of host(url)) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    return tones[hash % tones.length] ?? tones[0]!;
  };
  const condition = (code: number): string => {
    // OpenWeather condition ids first.
    if (code >= 200 && code < 300) return "Thunderstorms";
    if (code >= 300 && code < 600) return "Rain";
    if (code >= 600 && code < 700) return "Snow";
    if (code >= 700 && code < 800) return "Fog";
    if (code === 800) return "Clear";
    if (code > 800) return "Cloudy";
    if (code === 0) return "Clear";
    if (code <= 3) return "Cloudy";
    if (code === 45 || code === 48) return "Fog";
    if (code >= 51 && code <= 67) return "Rain";
    if (code >= 71 && code <= 77) return "Snow";
    if (code >= 80 && code <= 82) return "Showers";
    if (code >= 95) return "Thunderstorms";
    return "Current conditions";
  };

  const tileLabel = (link: Bookmark | HistoryEntry): string =>
    link.title || host(link.url);
  // The "+ Add a site" form under Pinned: a minimal prompt-free
  // URL + label pair reusing the custom-tile store.
  const addSiteOpen = signal(false);
  const addSiteUrl = signal("");
  const addSiteTitle = signal("");
  const submitAddSite = () => {
    const raw = addSiteUrl().trim();
    if (!raw) return;
    addCustomQuickLink(
      raw.includes("://") ? raw : `https://${raw}`,
      addSiteTitle(),
    );
    addSiteUrl.set("");
    addSiteTitle.set("");
    addSiteOpen.set(false);
  };
  const renderTile = (tileLink: TileLink) => (
    <View
      role="button"
      accessibilityLabel={`Open ${tileLabel(tileLink)}`}
      onPress={() => props.onOpen(tileLink.url)}
      onContextMenu={(event) =>
        void Menu.popup(
          [
            {
              label: "Open",
              onSelect: () => props.onOpen(tileLink.url),
            },
            {
              label: "Open in new tab",
              onSelect: () => props.onOpenNewTab(tileLink.url),
            },
            {
              label: "Copy link address",
              onSelect: () =>
                void Clipboard.writeText(tileLink.url).catch(() => undefined),
            },
            ...(tileLink.pinned
              ? [
                  {
                    label: "Remove",
                    onSelect: () =>
                      customQuickLinks().some(
                        (link) => link.url === tileLink.url,
                      )
                        ? removeCustomQuickLink(tileLink.url)
                        : bookmarks.update((current) => {
                            const next = current.filter(
                              (entry) => entry.url !== tileLink.url,
                            );
                            persist("surffish.bookmarks", next);
                            return next;
                          }),
                  },
                ]
              : [
                  {
                    label: "Pin site",
                    onSelect: () => {
                      bookmarks.update((current) => [
                        ...current,
                        {
                          url: tileLink.url,
                          title: tileLink.title || tileLink.url,
                          pinned: true,
                        },
                      ]);
                      persist("surffish.bookmarks", bookmarks());
                    },
                  },
                ]),
          ],
          event.pagePosition,
        )
      }
      hoverStyle={{ transform: "translateY(-2px)", opacity: 0.85 }}
      style={{
        width: tileWidth(),
        alignItems: "center",
        gap: 6,
        transitionProperty: "transform, opacity",
        transitionDuration: 150,
      }}
    >
      <View
        style={{
          ...chromeSurface(15),
          width: newTabIconSize() + 12,
          height: newTabIconSize() + 12,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {props.favicons?.[host(tileLink.url)]?.startsWith(
          "data:image/png;base64,",
        ) ? (
          <Image
            src={props.favicons[host(tileLink.url)]}
            fadeDuration={120}
            style={{
              width: newTabIconSize() * 0.75,
              height: newTabIconSize() * 0.75,
            }}
          />
        ) : (
          // No rasterized favicon yet: a rounded host badge
          // (initial on a tinted square), not a bare letter.
          <View
            style={{
              width: newTabIconSize(),
              height: newTabIconSize(),
              borderRadius: Math.max(8, newTabIconSize() / 4),
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: monogramTint(tileLink.url),
            }}
          >
            <Text
              style={{
                fontSize: Math.max(14, newTabIconSize() / 2.2),
                fontWeight: "700",
                color: "#ffffff",
                fontFamily: newTabFont(),
              }}
            >
              {(tileLabel(tileLink) || "?").slice(0, 1).toUpperCase()}
            </Text>
          </View>
        )}
      </View>
      {newTabShowLabels() ? (
        <Text
          style={{
            numberOfLines: 1,
            textAlign: "center",
            fontSize: 12,
            color: pal().ink,
            textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" }],
            fontFamily: newTabFont(),
          }}
        >
          {tileLabel(tileLink)}
        </Text>
      ) : null}
    </View>
  );
  const renderTileGroup = (label: string, tiles: TileLink[]) => (
    <View style={{ alignItems: "center", gap: 8 }}>
      <Text
        style={{
          fontSize: 11,
          fontWeight: "600",
          letterSpacing: 1,
          color: pal().ink,
          textShadow: [{ x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" }],
          fontFamily: newTabFont(),
        }}
      >
        {label}
      </Text>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 10,
          justifyContent: "center",
          width: Math.min(
            viewportWidth(),
            tiles.length * (tileWidth() + 10) - 10,
          ),
        }}
      >
        <Each of={tiles} key={(link) => link.url}>
          {(link) => renderTile(link())}
        </Each>
      </View>
    </View>
  );
  return (
    <View
      testID="newtab"
      style={{
        flex: 1,
        position: "relative",
        backgroundColor: newTabBackground(),
      }}
    >
      <Image
        testID={`newtab-photo-${photoCredit().id}`}
        src={photoSrc()}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          pointerEvents: "none",
        }}
      />
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          pointerEvents: "none",
          backgroundColor:
            theme() === "dark"
              ? `rgba(11, 21, 43, ${newTabPhotoDim()})`
              : `rgba(255, 255, 255, ${newTabPhotoDim()})`,
          backgroundImage: newTabGlow(),
          // Blurs the photo behind the overlay, softening it without
          // touching the foreground text and tiles.
          backdropFilter:
            newTabPhotoBlur() > 0 ? `blur(${newTabPhotoBlur()}px)` : undefined,
        }}
      />
      {/* Photo credit: plain text, bottom-left (Electron's placement);
          the Refresh/Next controls stay bottom-right as bare text. */}
      <Text
        role="link"
        onPress={() => props.onOpen(photoCredit().sourceUrl)}
        style={{
          position: "absolute",
          left: 16,
          bottom: 12,
          width: Math.max(0, viewportWidth() - 220),
          numberOfLines: 1,
          color: "#ffffff",
          fontSize: 11,
          textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
        }}
      >
        {`${photoCredit().title} \u00b7 ${photoCredit().creator} \u00b7 ${photoCredit().licenseName}`}
      </Text>
      <View
        style={{
          position: "absolute",
          right: 16,
          bottom: 12,
          flexDirection: "row",
          gap: 16,
        }}
      >
        <View
          role="button"
          accessibilityLabel="Refresh New Tab photos"
          onPress={() => photoRefreshNonce.set(photoRefreshNonce() + 1)}
          hoverStyle={{ opacity: 0.7 }}
        >
          <Text
            style={{
              color: "#ffffff",
              fontSize: 11,
              textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
            }}
          >
            Refresh photos
          </Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Next New Tab photo"
          onPress={() => photoOffset.set(photoOffset() + 1)}
          hoverStyle={{ opacity: 0.7 }}
        >
          <Text
            style={{
              color: "#ffffff",
              fontSize: 11,
              textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
            }}
          >
            Next photo
          </Text>
        </View>
      </View>
      {/* Customize: an on-page panel for the everyday New Tab knobs,
          mirroring Electron's gear. Settings → Appearance has the rest. */}
      <View
        role="button"
        testID="newtab-customize"
        accessibilityLabel="Customize New Tab"
        onPress={() => newTabCustomizeOpen.set(!newTabCustomizeOpen())}
        hoverStyle={{ opacity: 0.7 }}
        style={{
          position: "absolute",
          right: 16,
          bottom: 42,
          zIndex: 4,
          width: 32,
          height: 32,
          ...chromeSurface(16),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 16, color: "#ffffff" }}>⚙</Text>
      </View>
      {newTabCustomizeOpen() ? (
        <View
          style={{
            position: "absolute",
            right: 16,
            bottom: 80,
            zIndex: 5,
            width: 260,
            padding: 14,
            gap: 10,
            borderRadius: 12,
            backgroundColor: "rgba(20,26,36,0.92)",
            borderWidth: 1,
            borderColor: pal().hairline,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: "600", color: pal().ink }}>
              Customize
            </Text>
            <View
              role="button"
              accessibilityLabel="Close customize panel"
              onPress={() => newTabCustomizeOpen.set(false)}
              style={{ paddingHorizontal: 6, paddingVertical: 2 }}
            >
              <Text style={{ fontSize: 14, color: pal().ink }}>×</Text>
            </View>
          </View>
          <Each
            of={[
              {
                label: "Hide clock",
                value: newTabHideClock(),
                onChange: setNewTabHideClock,
              },
              {
                label: "Hide date",
                value: newTabHideDate(),
                onChange: setNewTabHideDate,
              },
              {
                label: "Seconds",
                value: newTabSeconds(),
                onChange: setNewTabSeconds,
              },
              {
                label: "Site labels",
                value: newTabShowLabels(),
                onChange: setNewTabShowLabels,
              },
            ]}
            key={(row) => row.label}
          >
            {(row) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ fontSize: 13, color: pal().ink }}>
                  {row().label}
                </Text>
                <StyledSwitch
                  checked={row().value}
                  accessibilityLabel={`Customize ${row().label}`}
                  onChange={(event) => row().onChange(event.checked)}
                />
              </View>
            )}
          </Each>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 13, color: pal().ink }}>Photo dim</Text>
            <Each of={[0, 0.3, 0.6, 0.7]} key={(value) => value}>
              {(value) => (
                <View
                  role="button"
                  accessibilityLabel={`Customize photo dim ${Math.round(value() * 100)} percent`}
                  onPress={() => setNewTabPhotoDim(value())}
                  style={{
                    height: 26,
                    paddingHorizontal: 8,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      newTabPhotoDim() === value()
                        ? pal().rowSelected
                        : pal().field,
                  }}
                >
                  <Text style={{ fontSize: 11, color: pal().ink }}>
                    {value() === 0 ? "Off" : `${Math.round(value() * 100)}%`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 13, color: pal().ink }}>Photo blur</Text>
            <Each of={[0, 4, 8, 12]} key={(value) => value}>
              {(value) => (
                <View
                  role="button"
                  accessibilityLabel={`Customize photo blur ${value()}px`}
                  onPress={() => setNewTabPhotoBlur(value())}
                  style={{
                    height: 26,
                    paddingHorizontal: 8,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      newTabPhotoBlur() === value()
                        ? pal().rowSelected
                        : pal().field,
                  }}
                >
                  <Text style={{ fontSize: 11, color: pal().ink }}>
                    {value() === 0 ? "Off" : `${value()}px`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
          <View
            testID="newtab-all-settings"
            role="button"
            accessibilityLabel="All New Tab settings"
            onPress={() => {
              newTabCustomizeOpen.set(false);
              props.onSettings();
            }}
            hoverStyle={{ backgroundColor: pal().rowHover }}
            style={{
              height: 30,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: pal().hairline,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: pal().field,
            }}
          >
            <Text style={{ fontSize: 12, color: pal().ink }}>
              All settings…
            </Text>
          </View>
        </View>
      ) : null}
      <Scroll
        onLayout={({ bounds }) => {
          if (viewportHeight() !== bounds.size.height)
            viewportHeight.set(bounds.size.height);
          if (viewportWidth() !== bounds.size.width)
            viewportWidth.set(bounds.size.width);
        }}
        style={{
          flex: 1,
          minHeight: 0,
          marginHorizontal: 20,
          marginTop:
            (props.headerInset ?? 0) +
            (newTabWeatherEnabled() && newTabWeatherPosition() === "corner"
              ? 50
              : 18),
          marginBottom: 44,
        }}
      >
        {hasClock() ? (
          <View
            onLayout={(event) => {
              if (newTabClockHeight() !== event.bounds.size.height)
                newTabClockHeight.set(event.bounds.size.height);
            }}
            style={{
              marginTop: clockTop(),
              width: "100%",
              alignItems:
                newTabClockPosition() === "left"
                  ? "flex-start"
                  : newTabClockPosition() === "right"
                    ? "flex-end"
                    : "center",
              gap: 16,
            }}
          >
            {newTabGreeting() ? (
              <Text
                style={{
                  fontSize: 18,
                  color: pal().ink,
                  textShadow: [
                    { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                  ],
                  fontFamily: newTabFont(),
                }}
              >
                {(() => {
                  // Greeting follows the primary time zone, not local time.
                  const primary = newTabPrimaryTz();
                  const offset =
                    primary === "local"
                      ? null
                      : manualZoneOffset(primary, now());
                  const hour =
                    offset === null
                      ? now().getHours()
                      : new Date(
                          now().getTime() + offset * 60_000,
                        ).getUTCHours();
                  return hour < 12
                    ? "Good morning"
                    : hour < 18
                      ? "Good afternoon"
                      : "Good evening";
                })()}
              </Text>
            ) : null}
            {!newTabHideClock() || !newTabHideDate() ? (
              <View style={{ alignItems: "center", gap: 2 }}>
                {!newTabHideClock() ? (
                  <Text
                    testID="newtab-clock"
                    style={{
                      fontSize: Math.min(
                        78 * clockScaleOf(),
                        viewportWidth() / (newTabSeconds() ? 5.8 : 4.5),
                      ),
                      fontWeight: newTabClockWeight() as "200" | "400" | "600",
                      letterSpacing: -2,
                      color: pal().ink,
                      textShadow: [
                        { x: 0, y: 2, blur: 18, color: "rgba(0,0,0,0.58)" },
                        { x: 0, y: 1, blur: 4, color: "rgba(0,0,0,0.45)" },
                      ],
                      fontFamily: newTabMonoDigits() ? "SF Mono" : newTabFont(),
                    }}
                  >
                    {formatClock(
                      now(),
                      newTabPrimaryTz() === "local"
                        ? undefined
                        : newTabPrimaryTz(),
                    )}
                  </Text>
                ) : null}
                {newTabPrimaryTz() !== "local" ? (
                  <Text
                    style={{
                      fontSize: 13,
                      letterSpacing: 0.4,
                      color: pal().ink,
                      textShadow: [
                        { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                      ],
                      fontFamily: newTabFont(),
                    }}
                  >
                    {WORLD_CLOCK_OPTIONS.find(
                      (zone) => zone.tz === newTabPrimaryTz(),
                    )?.name ?? newTabPrimaryTz()}
                  </Text>
                ) : null}
                {!newTabHideDate() ? (
                  <Text
                    style={{
                      fontSize: 14,
                      letterSpacing: 0.4,
                      color: pal().ink,
                      textShadow: [
                        { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                      ],
                      fontFamily: newTabFont(),
                    }}
                  >
                    {formatDate(now())}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {worldClocks().length > 0 ? (
              <View
                style={{
                  width: Math.min(viewportWidth(), worldClocks().length * 136),
                  flexDirection: "row",
                  flexWrap: "wrap",
                  justifyContent: "center",
                  gap: 12,
                }}
              >
                <Each of={worldClocks()} key={(zone) => zone.tz}>
                  {(zone) => {
                    const current = zone();
                    const detail = [
                      zoneDayLabel(now(), current.tz).replace(/^ \u00b7 /, ""),
                      newTabShowDifferences()
                        ? zoneDifferenceLabel(now(), current.tz).trim()
                        : "",
                      newTabShowOffsets()
                        ? `(${zoneOffsetLabel(now(), current.tz)})`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" \u00b7 ");
                    return (
                      <View
                        style={{ alignItems: "center", gap: 2, width: 124 }}
                      >
                        <Text
                          style={{
                            fontSize: Math.min(28, 21 * clockScaleOf()),
                            fontWeight: "500",
                            letterSpacing: -0.4,
                            color: pal().ink,
                            textShadow: [
                              {
                                x: 0,
                                y: 2,
                                blur: 18,
                                color: "rgba(0,0,0,0.58)",
                              },
                              {
                                x: 0,
                                y: 1,
                                blur: 4,
                                color: "rgba(0,0,0,0.45)",
                              },
                            ],
                            fontFamily: newTabMonoDigits()
                              ? "SF Mono"
                              : newTabFont(),
                          }}
                        >
                          {zoneTime(now(), current.tz)}
                        </Text>
                        <Text
                          style={{
                            fontSize: 13,
                            letterSpacing: 0.4,
                            color: pal().ink,
                            textShadow: [
                              {
                                x: 0,
                                y: 1,
                                blur: 8,
                                color: "rgba(0,0,0,0.55)",
                              },
                            ],
                            fontFamily: newTabFont(),
                          }}
                        >
                          {current.name}
                        </Text>
                        {detail ? (
                          <Text
                            style={{
                              fontSize: 11,
                              letterSpacing: 0.4,
                              color: pal().ink,
                              textShadow: [
                                {
                                  x: 0,
                                  y: 1,
                                  blur: 8,
                                  color: "rgba(0,0,0,0.55)",
                                },
                              ],
                              fontFamily: newTabFont(),
                            }}
                          >
                            {detail}
                          </Text>
                        ) : null}
                      </View>
                    );
                  }}
                </Each>
              </View>
            ) : null}
          </View>
        ) : null}
        <View
          onLayout={(event) => {
            if (newTabColumnHeight() !== event.bounds.size.height)
              newTabColumnHeight.set(event.bounds.size.height);
          }}
          style={{
            width: "100%",
            marginTop:
              columnTop() - clockTop() - (hasClock() ? newTabClockHeight() : 0),
            // No maxWidth: this layout engine ignores it, and the
            // children now carry explicit widths, so alignItems centres
            // them at any window width.
            alignItems:
              newTabClockPosition() === "left"
                ? "flex-start"
                : newTabClockPosition() === "right"
                  ? "flex-end"
                  : "center",
            gap: 14,
          }}
        >
          {newTabWeatherEnabled() && newTabWeatherPosition() === "below" ? (
            <View
              style={{
                ...chromeSurface(22),
                width: Math.min(viewportWidth(), 172 + forecast().length * 104),
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "center",
                alignItems: "center",
                padding: 10,
                gap: 8,
                borderWidth: 1,
                borderColor: pal().hairline,
              }}
            >
              <View
                role="button"
                accessibilityLabel="Change weather city"
                onPress={() => cityPickerOpen.set(!cityPickerOpen())}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  width: 150,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  paddingVertical: 6,
                  borderRadius: 14,
                }}
              >
                <Text
                  style={{
                    fontSize: weatherFontSize() + 1,
                    fontWeight: "600",
                    color: pal().ink,
                    fontFamily: newTabFont(),
                    textAlign: "center",
                  }}
                >
                  {weatherFailed()
                    ? "Weather unavailable"
                    : weather()
                      ? `${weatherGlyph(weather()!.code)}  ${weatherTemp(weather()!.temp)} · ${condition(weather()!.code)}`
                      : "Weather…"}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: pal().accent,
                    fontFamily: newTabFont(),
                    numberOfLines: 1,
                  }}
                >
                  {`${city().name}  ⌄`}
                </Text>
              </View>
              <Each of={forecast()} key={(entry) => entry.day}>
                {(entry) => (
                  <View style={{ width: 96, alignItems: "center", gap: 3 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "600",
                        color: pal().ink,
                        fontFamily: newTabFont(),
                      }}
                    >
                      {`${entry().day}  ${weatherGlyph(entry().code)}`}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: pal().ink,
                        fontFamily: newTabFont(),
                      }}
                    >
                      {`${weatherTemp(entry().max)} / ${weatherTemp(entry().min)}`}
                    </Text>
                    {entry().precip !== undefined ? (
                      <Text
                        style={{
                          fontSize: 11,
                          color: pal().muted,
                          fontFamily: newTabFont(),
                        }}
                      >
                        {`${entry().precip}% rain`}
                      </Text>
                    ) : null}
                  </View>
                )}
              </Each>
            </View>
          ) : null}
          {newTabWeatherEnabled() && cityPickerOpen() ? (
            <View
              style={{
                ...chromeSurface(18),
                padding: 14,
                width: Math.min(viewportWidth(), 520),
                alignItems: "center",
                gap: 8,
              }}
            >
              <View
                role="button"
                accessibilityLabel="Use my location for weather"
                onPress={locateWeather}
                hoverStyle={{ opacity: 0.7 }}
              >
                <Text style={{ fontSize: 12, color: pal().accent }}>
                  Use my location
                </Text>
              </View>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  justifyContent: "center",
                  gap: 12,
                }}
              >
                <Each of={WEATHER_CITIES} key={(entry) => entry.id}>
                  {(entry) => (
                    <View
                      role="button"
                      accessibilityLabel={`Weather city ${entry().name}`}
                      onPress={() => loadWeather(entry())}
                      hoverStyle={{ opacity: 0.7 }}
                      style={{
                        paddingVertical: 2,
                        opacity: city().id === entry().id ? 1 : 0.55,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          color:
                            city().id === entry().id ? pal().accent : pal().ink,
                          fontFamily: newTabFont(),
                        }}
                      >
                        {entry().name}
                      </Text>
                    </View>
                  )}
                </Each>
                <Input
                  accessibilityLabel="Search weather city"
                  placeholder="Search a city…"
                  value={cityQuery()}
                  onChange={(event) => searchCities(event.value)}
                  style={{
                    width: 180,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: pal().field,
                    color: pal().ink,
                    fontSize: 11,
                  }}
                />
              </View>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  justifyContent: "center",
                  gap: 12,
                }}
              >
                <Each of={cityResults()} key={(entry) => entry.id}>
                  {(entry) => (
                    <View
                      role="button"
                      accessibilityLabel={`Weather city ${entry().name}`}
                      onPress={() => {
                        cityQuery.set("");
                        cityPickerOpen.set(false);
                        loadWeather(entry());
                      }}
                      hoverStyle={{ opacity: 0.7 }}
                      style={{ paddingVertical: 2 }}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          color: pal().accent,
                          fontFamily: newTabFont(),
                        }}
                      >
                        {entry().name}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          ) : null}
          {/* Shortcuts wrap when a split pane or the sidebar narrows the page. */}
          {pinnedTiles().length > 0
            ? renderTileGroup("Pinned", pinnedTiles())
            : null}
          {addSiteOpen() ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "center",
                width: Math.min(viewportWidth(), 480),
                gap: 8,
                padding: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: pal().hairline,
                backgroundColor:
                  theme() === "dark"
                    ? "rgba(23,35,49,0.7)"
                    : "rgba(255,255,255,0.7)",
                alignItems: "center",
              }}
            >
              <Input
                testID="newtab-add-site-url"
                value={addSiteUrl()}
                placeholder="https://example.org"
                accessibilityLabel="New site URL"
                onChange={(event) => addSiteUrl.set(event.value)}
                onSubmit={() => submitAddSite()}
                style={{
                  width: Math.min(220, Math.max(100, viewportWidth() - 30)),
                  height: 32,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: pal().field,
                  color: pal().ink,
                  fontSize: 12,
                }}
              />
              <Input
                testID="newtab-add-site-title"
                value={addSiteTitle()}
                placeholder="Label"
                accessibilityLabel="New site label"
                onChange={(event) => addSiteTitle.set(event.value)}
                onSubmit={() => submitAddSite()}
                style={{
                  width: 120,
                  height: 32,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: pal().field,
                  color: pal().ink,
                  fontSize: 12,
                }}
              />
              <View
                role="button"
                testID="newtab-add-site-submit"
                accessibilityLabel="Add site"
                onPress={submitAddSite}
                hoverStyle={{ opacity: 0.85 }}
                style={{
                  height: 32,
                  paddingHorizontal: 14,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: pal().accent,
                }}
              >
                <Text
                  style={{ fontSize: 12, fontWeight: "600", color: "#ffffff" }}
                >
                  Add
                </Text>
              </View>
            </View>
          ) : (
            <View
              role="button"
              testID="newtab-add-site"
              accessibilityLabel="Add a site"
              onPress={() => addSiteOpen.set(true)}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                ...chromeSurface(14),
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderWidth: 1,
                borderColor: pal().hairline,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: pal().ink,
                  textShadow: [
                    { x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" },
                  ],
                  fontFamily: newTabFont(),
                }}
              >
                + Add a site
              </Text>
            </View>
          )}
          {visitedTiles().length > 0
            ? renderTileGroup("Most visited", visitedTiles())
            : null}
        </View>
      </Scroll>
      {newTabWeatherEnabled() && newTabWeatherPosition() === "corner" ? (
        <View
          style={{
            position: "absolute",
            top: (props.headerInset ?? 0) + 10,
            right: 16,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            pointerEvents: "auto",
          }}
        >
          <Text
            style={{
              fontSize: weatherFontSize(),
              color: pal().muted,
              fontFamily: newTabFont(),
              textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
            }}
          >
            {weatherFailed()
              ? "Weather unavailable"
              : weather()
                ? `${weatherGlyph(weather()!.code)} ${weatherTemp(weather()!.temp)} ${condition(weather()!.code)} · ${city().name}`
                : "Weather…"}
          </Text>
          <View
            role="button"
            accessibilityLabel="Change weather city"
            onPress={() => {
              const index = WEATHER_CITIES.findIndex(
                (entry) => entry.id === city().id,
              );
              loadWeather(WEATHER_CITIES[(index + 1) % WEATHER_CITIES.length]!);
            }}
            hoverStyle={{ opacity: 0.7 }}
          >
            <Text style={{ fontSize: 12, color: pal().accent }}>
              Change city
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
