/**
 * GTL Weather Live Data Engine (shared across prototypes)
 * - Cleanly fixes old Angular bugs: zero-padded dates, cycle_type=auto, AbortController,
 *   in-place 30s live updates (no flicker), metric conversions, gap detection,
 *   woodshop EMC %, Melbourne cool-change advisor, pressure trend, and time-machine lookup.
 */
(function (global) {
  const ZONES = [
    { id: 'outdoor', name: 'Outdoor', short: 'Out', icon: 'sun', color: '#ff8a2b', floor: 'outside', desc: 'Yard weather station' },
    { id: 'indoor', name: 'Living Room', short: 'Liv', icon: 'home', color: '#22c55e', floor: 'main', desc: 'Main floor console' },
    { id: 'temp_and_humidity_ch5', name: 'Bedroom', short: 'Bed', icon: 'moon', color: '#ec4899', floor: 'main', desc: 'Main floor bedroom' },
    { id: 'temp_and_humidity_ch1', name: 'Shed', short: 'Shed', icon: 'hammer', color: '#ef4444', floor: 'shed', desc: 'Woodworking shed (~35m²)' },
    { id: 'temp_and_humidity_ch2', name: 'Office', short: 'Off', icon: 'monitor', color: '#6366f1', floor: 'office', desc: 'Standalone office (~10m²)' },
    { id: 'temp_and_humidity_ch3', name: 'Dungeon', short: 'Dung', icon: 'layers', color: '#a855f7', floor: 'lower', desc: 'Lower level dungeon' },
    { id: 'temp_and_humidity_ch4', name: 'Subfloor', short: 'Sub', icon: 'shield', color: '#06b6d4', floor: 'lower', desc: 'Lower level subfloor' },
  ];

  const TIME_OPTIONS = [
    { id: '6h', label: '6h', ms: 6 * 3600e3 },
    { id: '24h', label: '24h', ms: 24 * 3600e3 },
    { id: '48h', label: '48h', ms: 48 * 3600e3 },
    { id: '7d', label: '7d', ms: 7 * 24 * 3600e3 },
    { id: '1m', label: '1m', ms: 30 * 24 * 3600e3 },
    { id: '3m', label: '3m', ms: 90 * 24 * 3600e3 },
    { id: '1y', label: '1y', ms: 365 * 24 * 3600e3 },
  ];

  function pad(n) { return String(n).padStart(2, '0'); }

  function formatEcowittDate(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function toNum(v) {
    if (v === null || v === undefined || v === '' || v === '--') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function convertWindToKmh(val, unit) {
    const n = toNum(val);
    if (n === null) return null;
    const u = String(unit || '').toLowerCase();
    if (u.includes('mph')) return +(n * 1.60934).toFixed(1);
    if (u.includes('m/s')) return +(n * 3.6).toFixed(1);
    if (u.includes('knot')) return +(n * 1.852).toFixed(1);
    return +n.toFixed(1);
  }

  function convertPressureToHpa(val, unit) {
    const n = toNum(val);
    if (n === null) return null;
    const u = String(unit || '').toLowerCase();
    if (u.includes('inhg')) return +(n * 33.8639).toFixed(1);
    if (u.includes('mmhg')) return +(n * 1.33322).toFixed(1);
    return +n.toFixed(1);
  }

  function convertRainToMm(val, unit) {
    const n = toNum(val);
    if (n === null) return null;
    const u = String(unit || '').toLowerCase();
    if (u.includes('in')) return +(n * 25.4).toFixed(2);
    return +n.toFixed(2);
  }

  function degToCompass(deg) {
    const n = toNum(deg);
    if (n === null) return '--';
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round(((n % 360) + 360) % 360 / 22.5) % 16];
  }

  /**
   * Hailwood-Horrobin wood Equilibrium Moisture Content (EMC %)
   * Standard Forest Products Lab formula used by woodworkers.
   */
  function calcWoodEMC(tempC, rhPct) {
    if (tempC === null || rhPct === null || rhPct <= 0 || rhPct >= 100) return null;
    const T = tempC * 9 / 5 + 32; // formula uses Fahrenheit
    const h = rhPct / 100;
    const W = 330 + 0.452 * T + 0.00415 * T * T;
    const k = 0.791 + 0.000463 * T - 0.000000844 * T * T;
    const k1 = 6.34 + 0.000775 * T - 0.0000935 * T * T;
    const k2 = 1.09 + 0.0284 * T - 0.0000904 * T * T;
    const emc = (1800 / W) * ((k * h) / (1 - k * h) + (k1 * k * h + 2 * k1 * k2 * k * k * h * h) / (1 + k1 * k * h + k1 * k2 * k * k * h * h));
    return +emc.toFixed(1);
  }

  function calcDewPoint(tempC, rhPct) {
    if (tempC === null || rhPct === null || rhPct <= 0) return null;
    const a = 17.625, b = 243.04;
    const alpha = Math.log(rhPct / 100) + (a * tempC) / (b + tempC);
    return +((b * alpha) / (a - alpha)).toFixed(1);
  }

  /**
   * Noble et al. (1980) / McArthur Australian eucalypt fine dead fuel moisture content (%).
   * Below 7% indicates rapid spread & high spotting; below 5% is extreme fire behaviour.
   */
  function calcFineFuelMoisture(tempC, rhPct) {
    if (tempC === null || rhPct === null || !Number.isFinite(tempC) || !Number.isFinite(rhPct)) return null;
    const t = Math.max(1, tempC);
    const rh = Math.max(1, Math.min(100, rhPct));
    const m = 5.658 + 0.04651 * rh + 0.0003151 * (rh * rh * rh) / t - 0.1854 * Math.pow(t, 0.77);
    return +Math.max(2, Math.min(35, m)).toFixed(1);
  }

  /** Vapour Pressure Deficit (kPa) — atmospheric drying power on fine fuels. */
  function calcVPD(tempC, rhPct) {
    if (tempC === null || rhPct === null || !Number.isFinite(tempC) || !Number.isFinite(rhPct)) return null;
    const es = 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
    const vpd = es * (1 - Math.max(0, Math.min(100, rhPct)) / 100);
    return +Math.max(0, vpd).toFixed(2);
  }

  function formatDurationSec(sec) {
    const mins = Math.round(Math.max(0, sec) / 60);
    if (mins <= 0) return '0m';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}m`;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }

  function angleDiffDeg(a, b) {
    if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
    const d = Math.abs(((a - b) % 360 + 540) % 360 - 180);
    return Math.round(d);
  }

  /**
   * Firefighter Fire-Weather Analytics (Crossover T > RH, 30-30-30 rule,
   * McArthur fine fuel moisture, VPD, dew point spread, and wind-shift watch).
   */
  function analyzeFireWeather(state) {
    if (!state) return null;
    const out = state.zones?.find(z => z.id === 'outdoor') || state.zones?.[0] || {};
    const inst = state.instruments || {};
    const liveTemp = out.temp ?? null;
    const liveRh = out.humidity ?? null;
    const liveDew = out.dewPoint ?? calcDewPoint(liveTemp, liveRh);
    const liveWind = inst.wind?.speed ?? null;
    const liveGust = inst.wind?.gust ?? null;
    const liveDir = inst.wind?.dir ?? null;
    const liveWindMax = Math.max(liveWind ?? 0, liveGust ?? 0);

    const liveMargin = (liveTemp !== null && liveRh !== null) ? +(liveTemp - liveRh).toFixed(1) : null;
    const liveCrossover = liveMargin !== null && liveMargin > 0;
    const liveHotDry30 = liveTemp !== null && liveRh !== null && liveTemp >= 30 && liveRh <= 30;
    const liveRule303030 = liveHotDry30 && liveWindMax >= 30;
    const liveFdfm = calcFineFuelMoisture(liveTemp, liveRh);
    const liveVpd = calcVPD(liveTemp, liveRh);
    const liveDewSpread = (liveTemp !== null && liveDew !== null) ? +(liveTemp - liveDew).toFixed(1) : null;

    const ts = state.timestamps || [];
    const tVals = state.series?.zones?.outdoor?.temp || [];
    const hVals = state.series?.zones?.outdoor?.humidity || [];
    const wVals = state.series?.windSpeed?.values || [];
    const gVals = state.series?.windGust?.values || [];
    const dVals = state.series?.windDir?.values || [];

    // Estimate typical sample step for clean duration accumulation
    let defaultStep = 300;
    if (ts.length >= 2) {
      const diffs = [];
      for (let i = 1; i < Math.min(ts.length, 40); i++) {
        const dt = ts[i] - ts[i - 1];
        if (dt > 0) diffs.push(dt);
      }
      if (diffs.length) {
        diffs.sort((a, b) => a - b);
        defaultStep = diffs[Math.floor(diffs.length / 2)];
      }
    }
    const maxStep = Math.max(defaultStep * 2.5, 3600);

    let crossoverSec = 0, crossoverCur = 0, crossoverMaxStreakSec = 0;
    let hotDry30Sec = 0, hotDry30Cur = 0, hotDry30MaxStreakSec = 0;
    let rule303030Sec = 0;
    let maxTemp = liveTemp, minRh = liveRh, maxGust = liveGust;
    let minFdfm = liveFdfm, maxVpd = liveVpd;
    let peakCrossover = null;
    const crossoverDays = new Set();
    const hotDry30Days = new Set();
    const crossoverFlags = new Array(ts.length).fill(0); // 0 = normal, 1 = T>RH, 2 = T>=30 & RH<=30

    for (let i = 0; i < ts.length; i++) {
      const t = tVals[i];
      const h = hVals[i];
      const g = gVals[i];
      const w = wVals[i];
      const dt = i > 0 ? Math.min(maxStep, Math.max(60, ts[i] - ts[i - 1])) : defaultStep;

      if (t !== null && (maxTemp === null || t > maxTemp)) maxTemp = t;
      if (h !== null && (minRh === null || h < minRh)) minRh = h;
      if (g !== null && (maxGust === null || g > maxGust)) maxGust = g;

      if (t !== null && h !== null) {
        const margin = +(t - h).toFixed(1);
        const fdfm = calcFineFuelMoisture(t, h);
        const vpd = calcVPD(t, h);
        if (fdfm !== null && (minFdfm === null || fdfm < minFdfm)) minFdfm = fdfm;
        if (vpd !== null && (maxVpd === null || vpd > maxVpd)) maxVpd = vpd;

        if (!peakCrossover || margin > peakCrossover.margin) {
          peakCrossover = { idx: i, ts: ts[i], temp: t, rh: h, margin, gust: g, dir: dVals[i] ?? null };
        }

        const isCross = t > h;
        const is3030 = t >= 30 && h <= 30;
        const is303030 = is3030 && Math.max(w ?? 0, g ?? 0) >= 30;

        if (isCross) {
          crossoverFlags[i] = is3030 ? 2 : 1;
          crossoverSec += dt;
          crossoverCur += dt;
          if (crossoverCur > crossoverMaxStreakSec) crossoverMaxStreakSec = crossoverCur;
          crossoverDays.add(dayKeyOf(ts[i]));
        } else {
          crossoverCur = 0;
        }

        if (is3030) {
          hotDry30Sec += dt;
          hotDry30Cur += dt;
          if (hotDry30Cur > hotDry30MaxStreakSec) hotDry30MaxStreakSec = hotDry30Cur;
          hotDry30Days.add(dayKeyOf(ts[i]));
        } else {
          hotDry30Cur = 0;
        }

        if (is303030) rule303030Sec += dt;
      } else {
        crossoverCur = 0;
        hotDry30Cur = 0;
      }
    }

    // Wind-shift watch: compare live direction vs ~1h ago
    let windShift = null;
    if (liveDir !== null && ts.length) {
      const targetTs = ts[ts.length - 1] - 3600;
      let bestIdx = -1, bestDiff = Infinity;
      for (let i = ts.length - 1; i >= 0; i--) {
        if (dVals[i] === null) continue;
        const diff = Math.abs(ts[i] - targetTs);
        if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
        if (ts[i] < targetTs - 1800) break;
      }
      if (bestIdx >= 0 && bestDiff <= 2700) {
        const prevDir = dVals[bestIdx];
        const deltaDeg = angleDiffDeg(liveDir, prevDir);
        windShift = {
          prevDir,
          prevCompass: degToCompass(prevDir),
          deltaDeg,
          isSharp: deltaDeg !== null && deltaDeg >= 45 && liveWindMax >= 12,
        };
      }
    }

    const fdfmMeta = liveFdfm === null ? { label: '--', cls: 'neutral' }
      : (liveFdfm < 5 ? { label: 'Extreme Spotting', cls: 'extreme' }
        : (liveFdfm < 7 ? { label: 'Very Dry · Fast Spread', cls: 'high' }
          : (liveFdfm < 10 ? { label: 'Dry Fuels', cls: 'elevated' }
            : (liveFdfm < 14 ? { label: 'Moderate Moisture', cls: 'neutral' }
              : { label: 'Damp Fuels', cls: 'quiet' }))));

    const vpdMeta = liveVpd === null ? { label: '--', cls: 'neutral' }
      : (liveVpd >= 4.0 ? { label: 'Extreme Drying', cls: 'extreme' }
        : (liveVpd >= 2.5 ? { label: 'Rapid Fuel Drying', cls: 'high' }
          : (liveVpd >= 1.5 ? { label: 'Active Drying', cls: 'elevated' }
            : { label: 'Mild Air', cls: 'quiet' })));

    let status;
    if (liveRule303030 || (liveHotDry30 && (liveFdfm ?? 99) < 5) || (liveCrossover && (liveMargin ?? 0) >= 10)) {
      status = { level: 'extreme', badge: '🔥 EXTREME CROSSOVER', sub: `Temp ${liveTemp}°C exceeds RH ${liveRh}% by +${liveMargin}` };
    } else if (liveHotDry30) {
      status = { level: 'high', badge: '🚨 30/30 HOT & DRY', sub: `Live ${liveTemp}°C with ${liveRh}% RH — rapid fine fuel drying` };
    } else if (liveCrossover) {
      status = { level: 'high', badge: '🔥 CROSSOVER ACTIVE', sub: `Temp (${liveTemp}°C) > RH (${liveRh}%) right now` };
    } else if (hotDry30Sec > 0) {
      status = { level: 'elevated', badge: '⚠️ 30/30 HIT IN WINDOW', sub: `${formatDurationSec(hotDry30Sec)} above 30°C & under 30% RH` };
    } else if (crossoverSec > 0 || (liveFdfm !== null && liveFdfm < 7)) {
      status = { level: 'elevated', badge: '⚡ ELEVATED DRYING', sub: crossoverSec > 0 ? `Crossover lasted ${formatDurationSec(crossoverSec)} in ${state.rangeId}` : `Fine fuel moisture at ${liveFdfm}%` };
    } else {
      status = { level: 'quiet', badge: '✓ LOW FIRE WEATHER', sub: liveMargin !== null ? `Temp is ${Math.abs(liveMargin)} below RH · Fuels steady` : 'Station monitoring live' };
    }

    return {
      live: {
        temp: liveTemp, rh: liveRh, dew: liveDew, dewSpread: liveDewSpread,
        wind: liveWind, gust: liveGust, dir: liveDir, compass: degToCompass(liveDir),
        margin: liveMargin, crossover: liveCrossover, hotDry30: liveHotDry30, rule303030: liveRule303030,
        fdfm: liveFdfm, fdfmMeta, vpd: liveVpd, vpdMeta,
        solar: inst.solar?.value ?? null,
        press: inst.pressure?.value ?? null,
        pressDelta3h: inst.pressure?.delta3h ?? null,
        pressTrend: inst.pressure?.trend ?? 'Steady',
        rainDaily: inst.rain?.daily ?? 0,
        rainWeekly: inst.rain?.weekly ?? 0,
      },
      window: {
        rangeId: state.rangeId,
        crossoverSec,
        crossoverMaxStreakSec,
        crossoverDays: crossoverDays.size,
        hotDry30Sec,
        hotDry30MaxStreakSec,
        hotDry30Days: hotDry30Days.size,
        rule303030Sec,
        maxTemp, minRh, maxGust, minFdfm, maxVpd,
        peakCrossover,
        crossoverFlags,
      },
      windShift,
      status,
    };
  }

  function uvInfo(uvi) {
    const u = toNum(uvi);
    if (u === null) return { label: '--', color: '#94a3b8', advice: '' };
    if (u < 3) return { label: 'Low', color: '#22c55e', advice: 'Minimal protection needed' };
    if (u < 6) return { label: 'Moderate', color: '#eab308', advice: 'Hat & sunscreen midday' };
    if (u < 8) return { label: 'High', color: '#f97316', advice: 'Seek shade & slip-slop-slap' };
    if (u < 11) return { label: 'Very High', color: '#ef4444', advice: 'Extra sun protection needed' };
    return { label: 'Extreme', color: '#a855f7', advice: 'Avoid direct midday sun' };
  }

  const TEMP_COLOR_STOPS = [
    [10, 56, 189, 248],
    [18, 20, 184, 166],
    [22.5, 34, 197, 94],
    [26.5, 245, 158, 11],
    [31, 249, 115, 22],
    [37, 239, 68, 68],
  ];

  function tempToColor(tempC) {
    if (tempC === null || !Number.isFinite(tempC)) return 'rgb(71,85,105)';
    // Smooth perceptual palette: 10°C deep blue -> 18°C cool teal -> 23°C emerald -> 27°C amber -> 33°C+ coral-red
    const first = TEMP_COLOR_STOPS[0];
    if (tempC <= first[0]) return `rgb(${first[1]},${first[2]},${first[3]})`;
    const last = TEMP_COLOR_STOPS[TEMP_COLOR_STOPS.length - 1];
    if (tempC >= last[0]) return `rgb(${last[1]},${last[2]},${last[3]})`;
    for (let i = 0; i < TEMP_COLOR_STOPS.length - 1; i++) {
      const s0 = TEMP_COLOR_STOPS[i];
      const s1 = TEMP_COLOR_STOPS[i + 1];
      if (tempC >= s0[0] && tempC <= s1[0]) {
        const f = (tempC - s0[0]) / (s1[0] - s0[0]);
        const r = Math.round(s0[1] + (s1[1] - s0[1]) * f);
        const g = Math.round(s0[2] + (s1[2] - s0[2]) * f);
        const b = Math.round(s0[3] + (s1[3] - s0[3]) * f);
        return `rgb(${r},${g},${b})`;
      }
    }
    return 'rgb(245,158,11)';
  }

  function arrMinMax(arr) {
    let min = Infinity, max = -Infinity, count = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v !== null && Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
        count++;
      }
    }
    return count ? { min, max, count } : null;
  }

  function arrMax(arr) {
    let max = -Infinity, found = false;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v !== null && Number.isFinite(v)) {
        if (v > max) max = v;
        found = true;
      }
    }
    return found ? max : null;
  }

  const FMT_TIME = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
  const FMT_WD_HR = new Intl.DateTimeFormat([], { weekday: 'short', hour: 'numeric' });
  const FMT_DAY_MON = new Intl.DateTimeFormat([], { day: 'numeric', month: 'short' });
  const FMT_WD_DAY_MON = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short' });
  const FMT_WD_DAY = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric' });
  const FMT_WD = new Intl.DateTimeFormat([], { weekday: 'short' });
  const FMT_MON = new Intl.DateTimeFormat([], { month: 'short' });
  const FMT_MON_YR = new Intl.DateTimeFormat([], { month: 'short', year: '2-digit' });
  const FMT_FULL = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  function formatShortTime(tsSec, rangeId) {
    const d = new Date(tsSec * 1000);
    if (rangeId === '6h' || rangeId === '24h') return FMT_TIME.format(d);
    if (rangeId === '48h' || rangeId === '7d') return FMT_WD_HR.format(d);
    return FMT_DAY_MON.format(d);
  }

  function formatFullTime(tsSec) {
    return FMT_FULL.format(new Date(tsSec * 1000));
  }

  function formatMonthShort(tsSec) {
    return FMT_MON.format(new Date(tsSec * 1000));
  }

  function formatMonthYear(tsSec) {
    return FMT_MON_YR.format(new Date(tsSec * 1000));
  }

  function dayKeyOf(tsSec) {
    const d = new Date(tsSec * 1000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /**
   * Astronomical solar position for local weather station coordinates (-37.673, 145.158).
   * Pure UTC math so sunrise/sunset, elevation, and arc position are exact year-round.
   */
  function getSolarPosition(tsSec, lat = -37.673, lon = 145.158) {
    const RAD = Math.PI / 180;
    const DEG = 180 / Math.PI;
    const n = tsSec / 86400 + 2440587.5 - 2451545.0;
    const L = ((280.460 + 0.9856474 * n) % 360 + 360) % 360;
    const g = ((357.528 + 0.9856003 * n) % 360 + 360) % 360;
    const lam = L + 1.915 * Math.sin(g * RAD) + 0.020 * Math.sin(2 * g * RAD);
    const eps = 23.439 - 0.0000004 * n;
    const sinDec = Math.sin(eps * RAD) * Math.sin(lam * RAD);
    const dec = Math.asin(sinDec);
    const ra = Math.atan2(Math.cos(eps * RAD) * Math.sin(lam * RAD), Math.cos(lam * RAD)) * DEG;
    const gmst = ((280.46061837 + 360.98564736629 * n) % 360 + 360) % 360;
    const ha = ((gmst + lon - ra) % 360 + 540) % 360 - 180;
    const sinEl = Math.sin(lat * RAD) * sinDec + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(ha * RAD);
    const elev = Math.asin(Math.max(-1, Math.min(1, sinEl))) * DEG;
    const cosHa0 = Math.max(-1, Math.min(1, (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinDec) / (Math.cos(lat * RAD) * Math.cos(dec))));
    const ha0 = Math.acos(cosHa0) * DEG;
    const dayFrac = ha0 > 0 ? (ha + ha0) / (2 * ha0) : 0.5;
    const nightSpan = 360 - 2 * ha0;
    const nightDelta = ha >= ha0 ? (ha - ha0) : (ha + 360 - ha0);
    const nightFrac = nightSpan > 0 ? Math.max(0, Math.min(1, nightDelta / nightSpan)) : 0.5;
    const clearSkySolar = elev > 0 ? Math.round(980 * Math.pow(Math.sin(elev * RAD), 1.15)) : 0;
    return { elev, dayFrac, nightFrac, clearSkySolar, isSunUp: elev > -0.833 };
  }

  function hasHistoryPoints(hist) {
    if (!hist || typeof hist !== 'object' || Array.isArray(hist)) return false;
    for (const g of Object.keys(hist)) {
      const grp = hist[g];
      if (!grp || typeof grp !== 'object') continue;
      for (const m of Object.keys(grp)) {
        const list = grp[m]?.list;
        if (list && typeof list === 'object' && Object.keys(list).length > 0) return true;
      }
    }
    return false;
  }

  function isValidRealtime(rt) {
    return Boolean(rt && typeof rt === 'object' && !Array.isArray(rt) && Object.keys(rt).length > 0);
  }

  function sleepAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
      const t = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
      function onAbort() { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  }

  function extractOutdoorPreview(rt) {
    if (!rt || typeof rt !== 'object') return null;
    const out = rt.outdoor || {};
    let temp = toNum(out.temperature?.value);
    if (temp === null) return null;
    if (/F/i.test(String(out.temperature?.unit || ''))) temp = +((temp - 32) * 5 / 9).toFixed(1);
    const rh = toNum(out.humidity?.value);
    let feels = toNum(out.feels_like?.value);
    if (feels !== null && /F/i.test(String(out.feels_like?.unit || ''))) feels = +((feels - 32) * 5 / 9).toFixed(1);
    const windSpeed = convertWindToKmh(rt.wind?.wind_speed?.value, rt.wind?.wind_speed?.unit);
    const windDir = toNum(rt.wind?.wind_direction?.value);
    const rtRain = rt.rainfall || rt.rainfall_piezo || {};
    const rainDaily = convertRainToMm(rtRain.daily?.value, rtRain.daily?.unit) ?? 0;
    const rainRate = convertRainToMm(rtRain.rain_rate?.value, rtRain.rain_rate?.unit) ?? 0;
    return { temp, rh, feels, windSpeed, compass: degToCompass(windDir), rainDaily, rainRate };
  }

  class WeatherEngine {
    constructor(options = {}) {
      this.apiBase = options.apiBase || '/api/ecowitt.php';
      this.accessKey = options.accessKey || new URLSearchParams(window.location.search).get('key') || '';
      this.rangeId = options.rangeId || new URLSearchParams(window.location.search).get('timeOption') || '24h';
      this.device = null;
      this.sensorGroups = [];
      this.state = null;
      this.abortController = null;
      this.realtimeTimer = null;
      this.historyTimer = null;
      this.listeners = new Set();
      this.statusListeners = new Set();
      this.rangeCache = new Map(); // rangeId -> { ts, hist, rt }
      this.loadSeq = 0;
      this.isLoadingRange = false;
      this.lastRealtimeAt = 0;
      this.lastHistoryAt = 0;
      this._lastApiStartAt = 0;
      this._visHandler = null;
      this.todayExtremes = null;
      this._histParseCache = new WeakMap();
    }

    onUpdate(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    onStatus(fn) { this.statusListeners.add(fn); return () => this.statusListeners.delete(fn); }
    emitStatus(stage, message, progress, preview = null) {
      this.statusListeners.forEach(fn => fn({ stage, message, progress, preview }));
    }
    emitState(meta = {}) {
      this.listeners.forEach(fn => fn(this.state, meta));
    }

    async apiCall(params, signal, maxRetries = 2) {
      const qs = new URLSearchParams(params).toString();
      const headers = { Accept: 'application/json' };
      if (this.accessKey) headers['X-Weather-Key'] = this.accessKey;
      const isHist = params.endpoint === 'history';
      let lastJson = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        // Respect Ecowitt's 1 req/sec rate limit upfront instead of hitting a rate-limit rejection + longer retry
        const elapsed = Date.now() - this._lastApiStartAt;
        if (this._lastApiStartAt > 0 && elapsed < 1050) {
          await sleepAbortable(1050 - elapsed, signal);
        }
        this._lastApiStartAt = Date.now();

        let res, json;
        try {
          res = await fetch(`${this.apiBase}?${qs}`, { headers, signal });
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) throw err;
          if (attempt < maxRetries) {
            await sleepAbortable(1150 * (attempt + 1), signal);
            continue;
          }
          throw err;
        }
        if (res.status === 401 || res.status === 403 || res.status === 400) {
          throw new Error(`HTTP ${res.status}`);
        }
        if (!res.ok) {
          if (attempt < maxRetries) {
            await sleepAbortable(1150 * (attempt + 1), signal);
            continue;
          }
          throw new Error(`HTTP ${res.status}`);
        }
        try {
          json = await res.json();
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) throw err;
          if (attempt < maxRetries) {
            await sleepAbortable(1150 * (attempt + 1), signal);
            continue;
          }
          throw err;
        }
        lastJson = json;
        const apiErr = json && json.code !== undefined && Number(json.code) !== 0;
        const emptyHist = isHist && !hasHistoryPoints(json?.data);
        if (!apiErr && !emptyHist) return json;
        if (attempt < maxRetries) {
          await sleepAbortable(1150 * (attempt + 1), signal);
          continue;
        }
      }
      return lastJson;
    }

    _discoverCacheKey() {
      return `gtlweather_disc_${this.accessKey.slice(0, 8)}`;
    }

    _readDiscoverCache() {
      const ttlMs = 7 * 24 * 60 * 60e3; // 7 days — station MAC & sensor list rarely change
      for (const store of [window.localStorage, window.sessionStorage]) {
        try {
          const raw = store?.getItem(this._discoverCacheKey());
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (parsed?.device?.mac && Array.isArray(parsed.sensorGroups) && parsed.sensorGroups.length && (Date.now() - parsed.ts) < ttlMs) {
            return parsed;
          }
        } catch {}
      }
      return null;
    }

    _writeDiscoverCache() {
      const payload = JSON.stringify({
        ts: Date.now(),
        device: this.device,
        sensorGroups: this.sensorGroups,
      });
      try { window.localStorage?.setItem(this._discoverCacheKey(), payload); } catch {}
      try { window.sessionStorage?.setItem(this._discoverCacheKey(), payload); } catch {}
    }

    _clearDiscoverCache() {
      try { window.localStorage?.removeItem(this._discoverCacheKey()); } catch {}
      try { window.sessionStorage?.removeItem(this._discoverCacheKey()); } catch {}
    }

    async _discoverStation() {
      this.emitStatus('connect', 'Connecting to weather station...', 18);
      const listResp = await this.apiCall({ endpoint: 'list' });
      const list = listResp?.data?.list || [];
      if (!list.length) throw new Error('No weather stations found');
      this.device = list[0];

      this.emitStatus('discover', `Syncing ${this.device.name} sensors...`, 38);
      const infoResp = await this.apiCall({ endpoint: 'info', mac: this.device.mac });
      const lastUpdate = infoResp?.data?.last_update || {};
      this.sensorGroups = Object.keys(lastUpdate).filter(k => k !== 'battery');
      this._writeDiscoverCache();
      const preview = extractOutdoorPreview(lastUpdate);
      if (preview) this.emitStatus('live', 'Got live outdoor reading · loading charts...', 58, preview);
    }

    async init() {
      const cached = this._readDiscoverCache();
      if (cached) {
        this.device = cached.device;
        this.sensorGroups = cached.sensorGroups;
        try {
          await this.loadRange(this.rangeId, true, true);
        } catch (err) {
          if (String(err?.message || '').includes('401')) throw err;
          this._clearDiscoverCache();
          await this._discoverStation();
          await this.loadRange(this.rangeId, true, true);
        }
      } else {
        await this._discoverStation();
        await this.loadRange(this.rangeId, true, true);
      }

      // Start visibility-aware background polling (avoids overlapping Ecowitt requests on wake-up)
      clearInterval(this.realtimeTimer);
      clearInterval(this.historyTimer);
      this.realtimeTimer = setInterval(() => {
        if (document.hidden || this.isLoadingRange) return;
        if (this.state && !this.state.timestamps.length) {
          this.loadRange(this.rangeId, false, true).catch(() => {});
        } else if (Date.now() - this.lastRealtimeAt >= 20000) {
          this.refreshRealtime().catch(() => {});
        }
      }, 30000);
      this.historyTimer = setInterval(() => {
        if (document.hidden || this.isLoadingRange) return;
        if (Date.now() - this.lastHistoryAt >= 240000 || (this.state && !this.state.timestamps.length)) {
          this.loadRange(this.rangeId, false, true).catch(() => {});
        }
      }, 300000);

      if (!this._visHandler && typeof document !== 'undefined') {
        this._visHandler = () => {
          if (document.hidden || !this.device || this.isLoadingRange) return;
          const now = Date.now();
          if ((this.state && !this.state.timestamps.length) || now - this.lastHistoryAt > 300000) {
            this.loadRange(this.rangeId, false, true).catch(() => {});
          } else if (now - this.lastRealtimeAt > 25000) {
            this.refreshRealtime().catch(() => {});
          }
        };
        document.addEventListener('visibilitychange', this._visHandler);
      }
      return this.state;
    }

    async loadRange(rangeId, withStatus = false, force = false) {
      const seq = ++this.loadSeq;
      const opt = TIME_OPTIONS.find(t => t.id === rangeId) || TIME_OPTIONS[1];

      // Serve fresh in-memory cached range immediately when switching ranges back & forth
      if (!force) {
        const hit = this.rangeCache.get(opt.id);
        if (hit && hasHistoryPoints(hit.hist) && (Date.now() - hit.ts) < 90000) {
          this.rangeId = opt.id;
          const latestRt = isValidRealtime(this.state?.rawRealtime) ? this.state.rawRealtime : hit.rt;
          this.state = this.buildState(hit.hist, latestRt);
          this.emitState({ realtimeOnly: false, fromCache: true });
          return this.state;
        }
      }

      if (this.abortController) this.abortController.abort();
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      this.isLoadingRange = true;

      const now = new Date();
      const start = new Date(now.getTime() - opt.ms);
      const callBack = this.sensorGroups.join(',');

      if (withStatus) this.emitStatus('realtime', 'Reading live outdoor sensors...', 30);

      try {
        // Fetch sequentially (not Promise.all) to respect Ecowitt's 1 req/sec rate limit.
        // Skip redundant real_time fetch when switching ranges within 10s of a fresh live reading.
        let rtData = isValidRealtime(this.state?.rawRealtime) ? this.state.rawRealtime : {};
        const needFreshRt = !isValidRealtime(rtData) || (Date.now() - this.lastRealtimeAt) > 10000;
        if (needFreshRt) {
          const rtResp = await this.apiCall({
            endpoint: 'real_time',
            mac: this.device.mac,
            call_back: callBack,
            temp_unitid: '1',
            rainfall_unitid: '12',
          }, signal);
          if (seq !== this.loadSeq) return this.state;
          if (isValidRealtime(rtResp?.data)) {
            rtData = rtResp.data;
            this.lastRealtimeAt = Date.now();
            if (withStatus) {
              const preview = extractOutdoorPreview(rtData);
              this.emitStatus('history', `Loading ${opt.label} charts & history...`, 72, preview);
            }
          }
        } else if (withStatus) {
          this.emitStatus('history', `Loading ${opt.label} charts & history...`, 72, extractOutdoorPreview(rtData));
        }

        const histResp = await this.apiCall({
          endpoint: 'history',
          mac: this.device.mac,
          start_date: formatEcowittDate(start),
          end_date: formatEcowittDate(now),
          cycle_type: 'auto',
          call_back: callBack,
          temp_unitid: '1',
          rainfall_unitid: '12',
        }, signal);

        if (seq !== this.loadSeq) return this.state;
        const freshHist = histResp?.data || {};
        const histOk = hasHistoryPoints(freshHist);

        // Never overwrite valid existing history with an empty/rate-limited history response
        if (!histOk && this.state?.rangeId === opt.id && hasHistoryPoints(this.state.rawHistory)) {
          this.state = this.buildState(this.state.rawHistory, rtData);
          this.emitState({ realtimeOnly: true });
          return this.state;
        }

        const histData = histOk ? freshHist : {};
        this.rangeId = opt.id;
        if (histOk) {
          this.lastHistoryAt = Date.now();
          this.rangeCache.set(opt.id, { ts: this.lastHistoryAt, hist: histData, rt: rtData });
        }

        if (withStatus) this.emitStatus('ready', 'Calibrating microclimate insights...', 100);
        this.state = this.buildState(histData, rtData);
        this.emitState({ realtimeOnly: false });
        return this.state;
      } finally {
        if (seq === this.loadSeq) this.isLoadingRange = false;
      }
    }

    async fetchRangePreview(rangeId, signal) {
      const opt = TIME_OPTIONS.find(t => t.id === rangeId) || TIME_OPTIONS[1];
      const latestRt = this.state?.rawRealtime || {};
      const hit = this.rangeCache.get(opt.id);
      if (hit && hasHistoryPoints(hit.hist) && (Date.now() - hit.ts) < 90000) {
        return this.buildState(hit.hist, latestRt, opt.id);
      }
      if (!this.device) return null;
      const now = new Date();
      const start = new Date(now.getTime() - opt.ms);
      const histResp = await this.apiCall({
        endpoint: 'history',
        mac: this.device.mac,
        start_date: formatEcowittDate(start),
        end_date: formatEcowittDate(now),
        cycle_type: 'auto',
        call_back: this.sensorGroups.join(','),
        temp_unitid: '1',
        rainfall_unitid: '12',
      }, signal);
      const histData = histResp?.data || {};
      const rtData = this.state?.rawRealtime || latestRt;
      if (hasHistoryPoints(histData)) {
        this.rangeCache.set(opt.id, { ts: Date.now(), hist: histData, rt: rtData });
      }
      return this.buildState(histData, rtData, opt.id);
    }

    async refreshRealtime() {
      if (!this.device || !this.state || this.isLoadingRange) return;
      const seqAtStart = this.loadSeq;
      const rtResp = await this.apiCall({
        endpoint: 'real_time',
        mac: this.device.mac,
        call_back: this.sensorGroups.join(','),
        temp_unitid: '1',
        rainfall_unitid: '12',
      }, undefined, 1);
      if (seqAtStart !== this.loadSeq || !this.state) return;
      if (!isValidRealtime(rtResp?.data)) return;
      const rtData = rtResp.data;
      this.lastRealtimeAt = Date.now();
      const cached = this.rangeCache.get(this.rangeId);
      if (cached) cached.rt = rtData;
      this.state = this.buildState(this.state.rawHistory, rtData);
      this.emitState({ realtimeOnly: true });
    }

    _parseHistory(hist, activeRangeId) {
      if (hist && typeof hist === 'object') {
        const byRange = this._histParseCache.get(hist);
        if (byRange && byRange.has(activeRangeId)) return byRange.get(activeRangeId);
      }

      // Collect unified sorted numeric timestamps (seconds)
      const tsSet = new Set();
      const addListTs = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        for (const k of Object.keys(obj)) {
          const n = Number(k);
          if (Number.isFinite(n)) tsSet.add(n);
        }
      };

      if (hist && typeof hist === 'object') {
        for (const g of Object.keys(hist)) {
          const grp = hist[g];
          if (!grp || typeof grp !== 'object') continue;
          for (const m of Object.keys(grp)) {
            addListTs(grp[m]?.list);
          }
        }
      }

      const timestamps = Array.from(tsSet).sort((a, b) => a - b);

      const extractSeries = (group, metric, transform) => {
        const node = hist?.[group]?.[metric];
        const list = node?.list || {};
        const unit = node?.unit || '';
        const values = timestamps.map(ts => {
          const raw = list[String(ts)];
          return transform ? transform(raw, unit) : toNum(raw);
        });
        return { unit, values };
      };

      const rainGrp = hist?.rainfall ? 'rainfall' : (hist?.rainfall_piezo ? 'rainfall_piezo' : 'rainfall');
      const rainDailyRaw = extractSeries(rainGrp, 'daily', convertRainToMm);
      const rainRateRaw = extractSeries(rainGrp, 'rain_rate', convertRainToMm);
      const rainHourlyRaw = extractSeries(rainGrp, 'hourly', convertRainToMm);
      const rainWeeklyRaw = extractSeries(rainGrp, 'weekly', convertRainToMm);
      const rainMonthlyRaw = extractSeries(rainGrp, 'monthly', convertRainToMm);
      const rainYearlyRaw = extractSeries(rainGrp, 'yearly', convertRainToMm);

      const hasPos = (arr) => arr.some(v => v !== null && v > 0);

      const rainStepVals = new Array(timestamps.length).fill(0);
      const rainDailyVals = new Array(timestamps.length).fill(0);
      const useDailyRaw = hasPos(rainDailyRaw.values);

      if (useDailyRaw) {
        let prevDay = null, prevVal = null;
        for (let i = 0; i < timestamps.length; i++) {
          const v = rainDailyRaw.values[i];
          const dk = dayKeyOf(timestamps[i]);
          if (v === null) {
            rainDailyVals[i] = prevDay === dk && prevVal !== null ? prevVal : 0;
            continue;
          }
          rainDailyVals[i] = v;
          if (prevVal === null) {
            rainStepVals[i] = (activeRangeId === '6h' || activeRangeId === '24h') ? 0 : v;
          } else if (dk !== prevDay) {
            // If station daily counter hasn't reset at local midnight yet, take only the incremental delta
            if (prevVal > 0 && v >= prevVal && (v - prevVal) <= 25) {
              rainStepVals[i] = +(v - prevVal).toFixed(2);
            } else {
              rainStepVals[i] = v <= 25 ? v : 0;
            }
          } else if (v >= prevVal) {
            rainStepVals[i] = +(v - prevVal).toFixed(2);
          } else {
            // Same-day drop: ignore small jitter/recalibration dips; only accept a genuine reset to near-zero
            rainStepVals[i] = (v < prevVal * 0.5 && v <= 20) ? v : 0;
          }
          prevDay = dk;
          prevVal = v;
        }
      } else {
        // Fallback for long-range cycles (1m/3m/1y) if daily is omitted by Ecowitt: derive from yearly/monthly/weekly/hourly/rate
        const cumSrc = hasPos(rainYearlyRaw.values)
          ? rainYearlyRaw.values
          : (hasPos(rainMonthlyRaw.values)
            ? rainMonthlyRaw.values
            : (hasPos(rainWeeklyRaw.values) ? rainWeeklyRaw.values : null));
        if (cumSrc) {
          let prevVal = null, curDay = null, dayAcc = 0;
          for (let i = 0; i < timestamps.length; i++) {
            const v = cumSrc[i];
            const dk = dayKeyOf(timestamps[i]);
            if (dk !== curDay) { curDay = dk; dayAcc = 0; }
            if (v !== null && prevVal !== null) {
              const delta = v >= prevVal ? +(v - prevVal).toFixed(2) : v;
              // Guard against artificial rollover jumps > 300mm in one step
              const clean = delta <= 300 ? delta : 0;
              rainStepVals[i] = clean;
              dayAcc = +(dayAcc + clean).toFixed(2);
            }
            if (v !== null) prevVal = v;
            rainDailyVals[i] = dayAcc;
          }
        } else if (hasPos(rainHourlyRaw.values)) {
          let curDay = null, dayAcc = 0;
          for (let i = 0; i < timestamps.length; i++) {
            const dk = dayKeyOf(timestamps[i]);
            if (dk !== curDay) { curDay = dk; dayAcc = 0; }
            const v = rainHourlyRaw.values[i] ?? 0;
            rainStepVals[i] = v;
            dayAcc = +(dayAcc + v).toFixed(2);
            rainDailyVals[i] = dayAcc;
          }
        } else if (hasPos(rainRateRaw.values)) {
          let curDay = null, dayAcc = 0;
          for (let i = 0; i < timestamps.length; i++) {
            const dk = dayKeyOf(timestamps[i]);
            if (dk !== curDay) { curDay = dk; dayAcc = 0; }
            const dtH = i > 0 ? Math.min(4, Math.max(0.05, (timestamps[i] - timestamps[i - 1]) / 3600)) : 0.083;
            const est = +((rainRateRaw.values[i] ?? 0) * dtH).toFixed(2);
            rainStepVals[i] = est;
            dayAcc = +(dayAcc + est).toFixed(2);
            rainDailyVals[i] = dayAcc;
          }
        }
      }

      const series = {
        zones: {},
        solar: extractSeries('solar_and_uvi', 'solar'),
        uvi: extractSeries('solar_and_uvi', 'uvi'),
        rainDaily: { unit: 'mm', values: rainDailyVals },
        rainStep: { unit: 'mm', values: rainStepVals },
        rainRate: rainRateRaw,
        rainYearly: rainYearlyRaw,
        windSpeed: extractSeries('wind', 'wind_speed', convertWindToKmh),
        windGust: extractSeries('wind', 'wind_gust', convertWindToKmh),
        windDir: extractSeries('wind', 'wind_direction'),
        pressure: extractSeries('pressure', 'relative', convertPressureToHpa),
        soil: extractSeries('soil_ch1', 'soilmoisture'),
      };

      const zoneHistStats = {};
      for (const z of ZONES) {
        const tSeries = extractSeries(z.id, 'temperature').values;
        const hSeries = extractSeries(z.id, 'humidity').values;
        series.zones[z.id] = { temp: tSeries, humidity: hSeries };
        const tailStart = Math.max(0, tSeries.length - 24);
        const tailLen = tSeries.length - tailStart;
        let present = 0;
        for (let i = tailStart; i < tSeries.length; i++) {
          if (tSeries[i] !== null) present++;
        }
        zoneHistStats[z.id] = {
          tempStats: arrMinMax(tSeries),
          humStats: arrMinMax(hSeries),
          tailLen,
          signalPct: tailLen ? Math.round((present / tailLen) * 100) : null,
        };
      }

      const dayMap = new Map();
      const zoneDailyBase = {};
      for (const z of ZONES) zoneDailyBase[z.id] = {};
      let stepWindowSumRaw = 0;
      for (let i = 0; i < timestamps.length; i++) {
        const ts = timestamps[i];
        const dk = dayKeyOf(ts);
        let entry = dayMap.get(dk);
        if (!entry) {
          const d = new Date(ts * 1000);
          entry = {
            dateKey: dk,
            label: FMT_WD_DAY_MON.format(d),
            shortLabel: FMT_DAY_MON.format(d),
            weekday: FMT_WD.format(d),
            ts,
            peakIdx: i,
            peakScore: -1,
            mm: 0,
            stepSum: 0,
            maxRate: 0,
          };
          dayMap.set(dk, entry);
        }
        for (const z of ZONES) {
          const tv = series.zones[z.id]?.temp?.[i];
          if (tv !== null && Number.isFinite(tv)) {
            const zMap = zoneDailyBase[z.id];
            let ex = zMap[dk];
            if (!ex) ex = zMap[dk] = { min: tv, max: tv };
            else {
              if (tv < ex.min) ex.min = tv;
              if (tv > ex.max) ex.max = tv;
            }
          }
        }
        const dailyV = rainDailyVals[i] ?? 0;
        const stepV = rainStepVals[i] ?? 0;
        const rateV = rainRateRaw.values[i] ?? 0;
        stepWindowSumRaw += stepV;
        if (dailyV > entry.mm) entry.mm = dailyV;
        entry.stepSum = +(entry.stepSum + stepV).toFixed(2);
        if (rateV > entry.maxRate) entry.maxRate = rateV;
        const score = rateV * 10 + stepV * 5 + (dailyV > 0 ? 0.01 : 0);
        if (score > entry.peakScore) {
          entry.peakScore = score;
          entry.peakIdx = i;
          entry.ts = ts;
        }
      }

      const parsed = {
        timestamps,
        series,
        useDailyRaw,
        zoneHistStats,
        dayEntries: Array.from(dayMap.values()),
        zoneDailyBase,
        stepWindowSum: +stepWindowSumRaw.toFixed(1),
        maxGustHist: arrMax(series.windGust.values),
        maxSolarHist: arrMax(series.solar.values),
        maxUviHist: arrMax(series.uvi.values),
      };

      if (hist && typeof hist === 'object') {
        let byRange = this._histParseCache.get(hist);
        if (!byRange) {
          byRange = new Map();
          this._histParseCache.set(hist, byRange);
        }
        byRange.set(activeRangeId, parsed);
      }
      return parsed;
    }

    buildState(hist, rt, rangeIdOverride = null) {
      const activeRangeId = rangeIdOverride || this.rangeId;
      const {
        timestamps,
        series,
        useDailyRaw,
        zoneHistStats,
        dayEntries,
        zoneDailyBase,
        stepWindowSum,
        maxGustHist,
        maxSolarHist,
        maxUviHist,
      } = this._parseHistory(hist, activeRangeId);

      const nowSec = Math.floor(Date.now() / 1000);
      let latestReadingTs = 0;

      const zones = ZONES.map(z => {
        const tSeries = series.zones[z.id].temp;
        const hStats = zoneHistStats[z.id];

        const rtGroup = rt?.[z.id] || {};
        const liveTemp = toNum(rtGroup?.temperature?.value);
        const liveHum = toNum(rtGroup?.humidity?.value);
        const liveFeels = toNum(rtGroup?.feels_like?.value);
        const liveApp = toNum(rtGroup?.app_temp?.value ?? rtGroup?.app_tempin?.value);
        const liveDew = toNum(rtGroup?.dew_point?.value) ?? calcDewPoint(liveTemp, liveHum);
        const readingTs = Number(rtGroup?.temperature?.time || rtGroup?.humidity?.time || 0);
        if (readingTs > latestReadingTs) latestReadingTs = readingTs;

        // Stats over window
        const minTemp = hStats.tempStats ? hStats.tempStats.min : liveTemp;
        const maxTemp = hStats.tempStats ? hStats.tempStats.max : liveTemp;
        const minHum = hStats.humStats ? hStats.humStats.min : liveHum;
        const maxHum = hStats.humStats ? hStats.humStats.max : liveHum;

        // 1-hour delta
        let delta1h = null;
        if (liveTemp !== null && timestamps.length) {
          const targetTs = (readingTs || timestamps[timestamps.length - 1]) - 3600;
          let bestIdx = -1, bestDiff = Infinity;
          for (let i = timestamps.length - 1; i >= 0; i--) {
            if (tSeries[i] === null) continue;
            const diff = Math.abs(timestamps[i] - targetTs);
            if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
            if (timestamps[i] < targetTs - 1800) break;
          }
          if (bestIdx >= 0 && bestDiff <= 2400) {
            delta1h = +(liveTemp - tSeries[bestIdx]).toFixed(1);
          }
        }

        const signalPct = hStats.tailLen ? hStats.signalPct : (liveTemp !== null ? 100 : 0);
        const ageSec = readingTs ? Math.max(0, nowSec - readingTs) : null;

        return {
          ...z,
          temp: liveTemp,
          humidity: liveHum,
          feelsLike: liveFeels,
          apparentTemp: liveApp,
          dewPoint: liveDew,
          emc: z.id === 'temp_and_humidity_ch1' ? calcWoodEMC(liveTemp, liveHum) : null,
          minTemp,
          maxTemp,
          minHum,
          maxHum,
          delta1h,
          signalPct,
          ageSec,
          readingTs,
          online: liveTemp !== null || Boolean(hStats.tempStats),
        };
      });

      // Live instruments
      const rtWind = rt?.wind || {};
      const windSpeed = convertWindToKmh(rtWind?.wind_speed?.value, rtWind?.wind_speed?.unit);
      const windGust = convertWindToKmh(rtWind?.wind_gust?.value, rtWind?.wind_gust?.unit);
      const windDir = toNum(rtWind?.wind_direction?.value);
      const windDirAvg = toNum(rtWind?.['10_minute_average_wind_direction']?.value);
      const maxGust = maxGustHist !== null ? maxGustHist : windGust;

      const rtSolar = rt?.solar_and_uvi || {};
      const solar = toNum(rtSolar?.solar?.value);
      const uvi = toNum(rtSolar?.uvi?.value);
      const maxSolar = maxSolarHist !== null ? maxSolarHist : solar;
      const maxUvi = maxUviHist !== null ? maxUviHist : uvi;

      const rtPress = rt?.pressure || {};
      const pressure = convertPressureToHpa(rtPress?.relative?.value, rtPress?.relative?.unit);
      // 3-hour pressure trend
      let pressureDelta3h = null;
      let pressureTrend = 'Steady';
      if (pressure !== null && timestamps.length) {
        const targetTs = timestamps[timestamps.length - 1] - 3 * 3600;
        let bestIdx = -1, bestDiff = Infinity;
        for (let i = timestamps.length - 1; i >= 0; i--) {
          if (series.pressure.values[i] === null) continue;
          const diff = Math.abs(timestamps[i] - targetTs);
          if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
        }
        if (bestIdx >= 0 && bestDiff <= 3600) {
          pressureDelta3h = +(pressure - series.pressure.values[bestIdx]).toFixed(1);
          if (pressureDelta3h >= 0.8) pressureTrend = 'Rising';
          else if (pressureDelta3h <= -0.8) pressureTrend = 'Falling';
        }
      }

      const rtRain = rt?.rainfall || rt?.rainfall_piezo || {};
      const rain = {
        rate: convertRainToMm(rtRain?.rain_rate?.value, rtRain?.rain_rate?.unit) ?? 0,
        daily: convertRainToMm(rtRain?.daily?.value, rtRain?.daily?.unit) ?? 0,
        event: convertRainToMm(rtRain?.event?.value, rtRain?.event?.unit) ?? 0,
        hour: convertRainToMm(rtRain?.['1_hour']?.value, rtRain?.['1_hour']?.unit) ?? 0,
        weekly: convertRainToMm(rtRain?.weekly?.value, rtRain?.weekly?.unit) ?? 0,
        monthly: convertRainToMm(rtRain?.monthly?.value, rtRain?.monthly?.unit) ?? 0,
        yearly: convertRainToMm(rtRain?.yearly?.value, rtRain?.yearly?.unit) ?? 0,
      };

      // Merge live zone temps and any previously observed full-day extremes for today without mutating cached base
      const todayKey = dayKeyOf(nowSec);
      const zoneDailyExtremes = {};
      for (const z of ZONES) {
        zoneDailyExtremes[z.id] = { ...zoneDailyBase[z.id] };
      }
      if (!this.todayExtremes || this.todayExtremes.dateKey !== todayKey) {
        this.todayExtremes = { dateKey: todayKey, zones: {} };
      }
      const todayZones = {};
      for (const z of zones) {
        let ext = zoneDailyExtremes[z.id][todayKey] ? { ...zoneDailyExtremes[z.id][todayKey] } : null;
        if (z.temp !== null && Number.isFinite(z.temp)) {
          ext = ext
            ? { min: Math.min(ext.min, z.temp), max: Math.max(ext.max, z.temp) }
            : { min: z.temp, max: z.temp };
        }
        const prev = this.todayExtremes.zones[z.id];
        if (prev) {
          ext = ext
            ? { min: Math.min(ext.min, prev.min), max: Math.max(ext.max, prev.max) }
            : { min: prev.min, max: prev.max };
        }
        if (ext) {
          zoneDailyExtremes[z.id][todayKey] = ext;
          this.todayExtremes.zones[z.id] = { min: ext.min, max: ext.max };
          todayZones[z.id] = ext;
        } else {
          todayZones[z.id] = { min: null, max: null };
        }
      }
      const todayOutdoor = todayZones.outdoor || { min: null, max: null };
      const dailyTotals = dayEntries.map(d => {
        const isToday = d.dateKey === todayKey;
        const mm = useDailyRaw ? d.mm : Math.max(d.mm, d.stepSum);
        const finalMm = isToday ? Math.max(mm, rain.daily) : mm;
        return { ...d, isToday, mm: +finalMm.toFixed(1) };
      });
      const dailyWindowSum = +dailyTotals.reduce((a, d) => a + d.mm, 0).toFixed(1);
      const windowTotal = (activeRangeId === '6h' || activeRangeId === '24h')
        ? +Math.max(stepWindowSum, activeRangeId === '24h' ? rain.daily : rain.hour).toFixed(1)
        : dailyWindowSum;
      const wetDaysList = dailyTotals.filter(d => d.mm >= 0.2);
      const rainyDays = wetDaysList.length;
      const wettestDay = wetDaysList.length
        ? wetDaysList.reduce((best, d) => (d.mm > best.mm ? d : best), wetDaysList[0])
        : null;
      const lastRainDay = wetDaysList.length ? wetDaysList[wetDaysList.length - 1] : null;
      let lastRainDaysAgo = null;
      if (lastRainDay) {
        const [y, m, da] = lastRainDay.dateKey.split('-').map(Number);
        const [ty, tm, tda] = todayKey.split('-').map(Number);
        lastRainDaysAgo = Math.max(0, Math.round((new Date(ty, tm - 1, tda) - new Date(y, m - 1, da)) / 86400000));
      }
      const roofLitres = Math.round(windowTotal * 220); // ~220m² combined house + shed + office roofs
      const wateringCans = Math.round(roofLitres / 9);
      const melbYearPct = Math.round((rain.yearly / 650) * 100);
      let mood;
      if (rain.rate >= 12) mood = { icon: '🌊', title: 'Bucket-Tipping Deluge!', sub: `${rain.rate.toFixed(1)} mm/h right now` };
      else if (rain.rate >= 4) mood = { icon: '⛈', title: 'Proper Melbourne Downpour!', sub: `${rain.rate.toFixed(1)} mm/h right now` };
      else if (rain.rate >= 1) mood = { icon: '🌧', title: 'Cozy Rain Falling', sub: `${rain.rate.toFixed(1)} mm/h right now` };
      else if (rain.rate > 0.1) mood = { icon: '🌦', title: 'Soft Mist & Drizzle', sub: `${rain.rate.toFixed(1)} mm/h right now` };
      else if (rain.daily >= 0.2) mood = { icon: '💧', title: 'Fresh Rain Today!', sub: `${rain.daily.toFixed(1)} mm collected today` };
      else if (windowTotal >= 25) mood = { icon: '🌿', title: 'Lush & Rainy Stretch', sub: `${windowTotal.toFixed(1)} mm across ${rainyDays} wet day${rainyDays === 1 ? '' : 's'}` };
      else if (windowTotal >= 0.2) mood = { icon: '☔', title: `${windowTotal.toFixed(1)} mm in ${activeRangeId}`, sub: lastRainDaysAgo === 0 ? 'Rained earlier today' : (lastRainDaysAgo === 1 ? 'Last rain yesterday' : `Last rain ${lastRainDaysAgo}d ago`) };
      else mood = { icon: '☁️', title: 'Waiting for Rain Clouds', sub: `0.0 mm in ${activeRangeId} · ${rain.yearly.toFixed(0)} mm this year` };

      const rainSummary = {
        windowTotal,
        dailyTotals,
        rainyDays,
        wettestDay,
        lastRainDay,
        lastRainDaysAgo,
        roofLitres,
        wateringCans,
        melbYearPct,
        mood,
      };

      // Atmosphere mood (for Live Sky Engine)
      const sunNow = getSolarPosition(latestReadingTs || nowSec);
      let skyMode = 'clear-day';
      if (rain.rate > 0.2) skyMode = 'rain';
      else if (!sunNow.isSunUp && (solar ?? 0) < 12) skyMode = sunNow.elev > -6 ? 'twilight' : 'night';
      else if (sunNow.elev <= 14) skyMode = 'golden-hour';
      else if ((zones[0].temp ?? 20) >= 29 && (solar ?? 0) >= 350) skyMode = 'hot-sun';
      else if (sunNow.clearSkySolar > 150 && (solar ?? 0) < sunNow.clearSkySolar * 0.4) skyMode = 'cloudy';

      // Smart Insights
      const outdoor = zones.find(z => z.id === 'outdoor');
      const indoor = zones.find(z => z.id === 'indoor');
      const shed = zones.find(z => z.id === 'temp_and_humidity_ch1');
      const dungeon = zones.find(z => z.id === 'temp_and_humidity_ch3');
      const subfloor = zones.find(z => z.id === 'temp_and_humidity_ch4');

      const outInDiff = (outdoor?.temp !== null && indoor?.temp !== null) ? +(outdoor.temp - indoor.temp).toFixed(1) : null;
      let coolChange = { status: 'neutral', title: 'Window Advisor', detail: 'Comparing outdoor & indoor temps...' };
      if (outInDiff !== null) {
        if (outInDiff <= -1.0) {
          coolChange = {
            status: 'good',
            title: 'Open the Windows!',
            detail: `Outside is ${Math.abs(outInDiff)}°C cooler than inside (${outdoor.temp}° vs ${indoor.temp}°)`
          };
        } else if (outInDiff >= 2.0) {
          coolChange = {
            status: 'hot',
            title: 'Keep Windows Closed',
            detail: `Outside is +${outInDiff}°C warmer than indoor (${outdoor.temp}° vs ${indoor.temp}°)`
          };
        } else {
          coolChange = {
            status: 'neutral',
            title: 'Balanced Temps',
            detail: `Outdoor (${outdoor.temp}°) & Indoor (${indoor.temp}°) are within ${Math.abs(outInDiff)}°C`
          };
        }
      }

      const woodshop = {
        emc: shed?.emc ?? null,
        status: shed?.emc === null ? 'neutral' : (shed.emc >= 7.5 && shed.emc <= 11.5 ? 'good' : 'warn'),
        title: shed?.emc !== null ? `Shed Timber EMC ${shed.emc}%` : 'Shed EMC --',
        detail: shed?.emc !== null
          ? (shed.emc >= 7.5 && shed.emc <= 11.5
            ? `Ideal Melbourne shop balance (${shed.temp}°C · ${shed.humidity}% RH)`
            : `Elevated timber movement window (${shed.temp}°C · ${shed.humidity}% RH)`)
          : 'Waiting for Shed sensor'
      };

      const dampZone = (dungeon?.humidity ?? 0) >= (subfloor?.humidity ?? 0) ? dungeon : subfloor;
      const dampWatch = {
        status: (dampZone?.humidity ?? 0) >= 75 ? 'warn' : ((dampZone?.humidity ?? 0) >= 68 ? 'watch' : 'good'),
        title: dampZone ? `${dampZone.name} ${dampZone.humidity}% RH` : 'Subfloor Watch',
        detail: dampZone && dampZone.dewPoint !== null
          ? `Dew pt ${dampZone.dewPoint}°C (${+(dampZone.temp - dampZone.dewPoint).toFixed(1)}°C margin · ${dampZone.temp}°C)`
          : 'Normal moisture margin'
      };

      const sortedByTemp = zones.filter(z => z.temp !== null).sort((a, b) => b.temp - a.temp);
      const hottest = sortedByTemp[0] || null;
      const coolest = sortedByTemp[sortedByTemp.length - 1] || null;
      const spread = (hottest && coolest) ? +(hottest.temp - coolest.temp).toFixed(1) : null;

      return {
        device: this.device,
        rangeId: activeRangeId,
        latestReadingTs,
        timestamps,
        zones,
        series,
        instruments: {
          wind: { speed: windSpeed, gust: windGust, maxGust, dir: windDir, dirAvg: windDirAvg, compass: degToCompass(windDir) },
          solar: { value: solar, max: maxSolar, uvi, maxUvi, uvMeta: uvInfo(uvi) },
          pressure: { value: pressure, delta3h: pressureDelta3h, trend: pressureTrend },
          rain,
        },
        skyMode,
        rainSummary,
        todayOutdoor,
        todayZones,
        zoneDailyExtremes,
        insights: { coolChange, woodshop, dampWatch, hottest, coolest, spread },
        rawHistory: hist,
        rawRealtime: rt,
      };
    }

    /** Get snapshot of every zone + instrument at any historical index (for Time-Machine!) */
    getSnapshotAt(index) {
      if (!this.state || !this.state.timestamps.length) return null;
      const i = Math.max(0, Math.min(this.state.timestamps.length - 1, index));
      const ts = this.state.timestamps[i];
      const dk = dayKeyOf(ts);
      const dayZones = {};
      for (const z of ZONES) {
        dayZones[z.id] = this.state.zoneDailyExtremes?.[z.id]?.[dk] || this.state.todayZones?.[z.id] || { min: null, max: null };
      }
      const dayOutdoor = dayZones.outdoor || this.state.todayOutdoor || { min: null, max: null };
      const zones = this.state.zones.map(z => {
        const t = this.state.series.zones[z.id]?.temp?.[i] ?? null;
        const h = this.state.series.zones[z.id]?.humidity?.[i] ?? null;
        return {
          ...z,
          temp: t,
          humidity: h,
          dewPoint: calcDewPoint(t, h),
          emc: z.id === 'temp_and_humidity_ch1' ? calcWoodEMC(t, h) : null,
        };
      });
      const windSpeed = this.state.series.windSpeed.values[i] ?? null;
      const windGust = this.state.series.windGust.values[i] ?? null;
      const windDir = this.state.series.windDir.values[i] ?? null;
      const solar = this.state.series.solar.values[i] ?? null;
      const uvi = this.state.series.uvi.values[i] ?? null;
      const pressure = this.state.series.pressure.values[i] ?? null;
      const rainDaily = this.state.series.rainDaily.values[i] ?? 0;
      const rainRate = this.state.series.rainRate.values[i] ?? 0;
      const rainStep = this.state.series.rainStep?.values?.[i] ?? 0;
      return {
        index: i,
        ts,
        isLive: i === this.state.timestamps.length - 1,
        dayOutdoor,
        dayZones,
        zones,
        instruments: {
          wind: { speed: windSpeed, gust: windGust, dir: windDir, compass: degToCompass(windDir) },
          solar: { value: solar, uvi, uvMeta: uvInfo(uvi) },
          pressure: { value: pressure },
          rain: { daily: rainDaily, rate: rainRate, step: rainStep },
        },
      };
    }

    exportCSV() {
      if (!this.state) return;
      const s = this.state;
      const headers = ['Timestamp', ...s.zones.flatMap(z => [`${z.name} Temp (C)`, `${z.name} RH (%)`]), 'Solar (W/m2)', 'UVI', 'Rain Daily (mm)', 'Rain Step (mm)', 'Rain Rate (mm/h)', 'Wind (km/h)', 'Gust (km/h)', 'Wind Dir (deg)', 'Pressure (hPa)'];
      const rows = [headers.join(',')];
      for (let i = s.timestamps.length - 1; i >= 0; i--) {
        const dt = new Date(s.timestamps[i] * 1000).toISOString();
        const cols = [
          dt,
          ...s.zones.flatMap(z => [s.series.zones[z.id].temp[i] ?? '', s.series.zones[z.id].humidity[i] ?? '']),
          s.series.solar.values[i] ?? '',
          s.series.uvi.values[i] ?? '',
          s.series.rainDaily.values[i] ?? '',
          s.series.rainStep?.values?.[i] ?? '',
          s.series.rainRate.values[i] ?? '',
          s.series.windSpeed.values[i] ?? '',
          s.series.windGust.values[i] ?? '',
          s.series.windDir.values[i] ?? '',
          s.series.pressure.values[i] ?? '',
        ];
        rows.push(cols.join(','));
      }
      const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gtl-weather-${s.rangeId}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  /** Pick clean newest-first row indices spaced by at least stepMinutes (0 = all rows) */
  function getTableIndices(timestamps, stepMinutes = 60) {
    if (!timestamps || !timestamps.length) return [];
    const out = [];
    if (!stepMinutes || stepMinutes <= 5) {
      for (let i = timestamps.length - 1; i >= 0; i--) out.push(i);
      return out;
    }
    const stepSec = stepMinutes * 60;
    let lastPicked = Infinity;
    for (let i = timestamps.length - 1; i >= 0; i--) {
      const ts = timestamps[i];
      if (lastPicked === Infinity || (lastPicked - ts) >= stepSec - 45) {
        out.push(i);
        lastPicked = ts;
      }
    }
    return out;
  }

  function formatCompactTime(tsSec, rangeId) {
    const d = new Date(tsSec * 1000);
    if (rangeId === '6h' || rangeId === '24h') return FMT_TIME.format(d);
    return `${FMT_WD_DAY.format(d)} ${FMT_TIME.format(d)}`;
  }

  global.GTLWeather = {
    ZONES,
    TIME_OPTIONS,
    WeatherEngine,
    degToCompass,
    calcWoodEMC,
    calcDewPoint,
    calcFineFuelMoisture,
    calcVPD,
    formatDurationSec,
    analyzeFireWeather,
    uvInfo,
    tempToColor,
    dayKeyOf,
    formatShortTime,
    formatFullTime,
    formatCompactTime,
    formatMonthShort,
    formatMonthYear,
    getSolarPosition,
    getTableIndices,
  };
})(window);
