/**
 * GTL Weather Live Data Engine (shared across prototypes)
 * - Cleanly fixes old Angular bugs: zero-padded dates, cycle_type=auto, AbortController,
 *   in-place 30s live updates (no flicker), metric conversions, gap detection,
 *   woodshop EMC %, Melbourne cool-change advisor, pressure trend, and time-machine lookup.
 */
(function (global) {
  const ZONES = [
    { id: 'outdoor', name: 'Outdoor', short: 'Out', icon: 'sun', color: '#ff8a2b', floor: 'outside', desc: 'Yard weather station' },
    { id: 'temp_and_humidity_ch2', name: 'Office', short: 'Off', icon: 'monitor', color: '#6366f1', floor: 'office', desc: 'Standalone office (~10m²)' },
    { id: 'temp_and_humidity_ch5', name: 'Bedroom', short: 'Bed', icon: 'moon', color: '#ec4899', floor: 'main', desc: 'Main floor bedroom' },
    { id: 'indoor', name: 'Living Room', short: 'Liv', icon: 'home', color: '#22c55e', floor: 'main', desc: 'Main floor console' },
    { id: 'temp_and_humidity_ch1', name: 'Shed', short: 'Shed', icon: 'hammer', color: '#ef4444', floor: 'shed', desc: 'Woodworking shed (~35m²)' },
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

  function uvInfo(uvi) {
    const u = toNum(uvi);
    if (u === null) return { label: '--', color: '#94a3b8', advice: '' };
    if (u < 3) return { label: 'Low', color: '#22c55e', advice: 'Minimal protection needed' };
    if (u < 6) return { label: 'Moderate', color: '#eab308', advice: 'Hat & sunscreen midday' };
    if (u < 8) return { label: 'High', color: '#f97316', advice: 'Seek shade & slip-slop-slap' };
    if (u < 11) return { label: 'Very High', color: '#ef4444', advice: 'Extra sun protection needed' };
    return { label: 'Extreme', color: '#a855f7', advice: 'Avoid direct midday sun' };
  }

  function tempToColor(tempC) {
    if (tempC === null) return '#475569';
    // Smooth perceptual palette: 10°C deep blue -> 18°C cool teal -> 23°C emerald -> 27°C amber -> 33°C+ coral-red
    const stops = [
      [10, [56, 189, 248]],
      [18, [20, 184, 166]],
      [22.5, [34, 197, 94]],
      [26.5, [245, 158, 11]],
      [31, [249, 115, 22]],
      [37, [239, 68, 68]],
    ];
    if (tempC <= stops[0][0]) return `rgb(${stops[0][1].join(',')})`;
    if (tempC >= stops[stops.length - 1][0]) return `rgb(${stops[stops.length - 1][1].join(',')})`;
    for (let i = 0; i < stops.length - 1; i++) {
      const [t0, c0] = stops[i];
      const [t1, c1] = stops[i + 1];
      if (tempC >= t0 && tempC <= t1) {
        const f = (tempC - t0) / (t1 - t0);
        const rgb = c0.map((v, idx) => Math.round(v + (c1[idx] - v) * f));
        return `rgb(${rgb.join(',')})`;
      }
    }
    return '#f59e0b';
  }

  function formatShortTime(tsSec, rangeId) {
    const d = new Date(tsSec * 1000);
    if (rangeId === '6h' || rangeId === '24h') {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    if (rangeId === '48h' || rangeId === '7d') {
      return d.toLocaleDateString([], { weekday: 'short', hour: 'numeric' });
    }
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }

  function formatFullTime(tsSec) {
    const d = new Date(tsSec * 1000);
    return d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  /**
   * Astronomical solar position for 72 Broad Gully Rd, Diamond Creek (-37.673, 145.158).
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
    }

    onUpdate(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    onStatus(fn) { this.statusListeners.add(fn); return () => this.statusListeners.delete(fn); }
    emitStatus(stage, message, progress) {
      this.statusListeners.forEach(fn => fn({ stage, message, progress }));
    }
    emitState() {
      this.listeners.forEach(fn => fn(this.state));
    }

    async apiCall(params, signal) {
      const qs = new URLSearchParams(params).toString();
      const headers = { Accept: 'application/json' };
      if (this.accessKey) headers['X-Weather-Key'] = this.accessKey;
      const res = await fetch(`${this.apiBase}?${qs}`, { headers, signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }

    async init() {
      this.emitStatus('connect', 'Connecting to 72 Broad Gully Rd...', 18);
      const listResp = await this.apiCall({ endpoint: 'list' });
      const list = listResp?.data?.list || [];
      if (!list.length) throw new Error('No weather stations found');
      this.device = list[0];

      this.emitStatus('discover', `Syncing ${this.device.name} sensors...`, 42);
      const infoResp = await this.apiCall({ endpoint: 'info', mac: this.device.mac });
      const lastUpdate = infoResp?.data?.last_update || {};
      this.sensorGroups = Object.keys(lastUpdate).filter(k => k !== 'battery');

      await this.loadRange(this.rangeId, true);

      // Start background polling (clean, no overlapping timers)
      clearInterval(this.realtimeTimer);
      clearInterval(this.historyTimer);
      this.realtimeTimer = setInterval(() => this.refreshRealtime().catch(() => {}), 30000);
      this.historyTimer = setInterval(() => this.loadRange(this.rangeId, false).catch(() => {}), 300000);
      return this.state;
    }

    async loadRange(rangeId, withStatus = false) {
      this.rangeId = rangeId;
      if (this.abortController) this.abortController.abort();
      this.abortController = new AbortController();
      const signal = this.abortController.signal;

      const opt = TIME_OPTIONS.find(t => t.id === rangeId) || TIME_OPTIONS[1];
      const now = new Date();
      const start = new Date(now.getTime() - opt.ms);
      const callBack = this.sensorGroups.join(',');

      if (withStatus) this.emitStatus('history', `Loading ${opt.label} atmospheric telemetry...`, 72);

      const [histResp, rtResp] = await Promise.all([
        this.apiCall({
          endpoint: 'history',
          mac: this.device.mac,
          start_date: formatEcowittDate(start),
          end_date: formatEcowittDate(now),
          cycle_type: 'auto',
          call_back: callBack,
          temp_unitid: '1',
          rainfall_unitid: '12',
        }, signal),
        this.apiCall({
          endpoint: 'real_time',
          mac: this.device.mac,
          call_back: callBack,
          temp_unitid: '1',
          rainfall_unitid: '12',
        }, signal),
      ]);

      if (withStatus) this.emitStatus('ready', 'Calibrating microclimate insights...', 100);
      this.state = this.buildState(histResp?.data || {}, rtResp?.data || {});
      this.emitState();
      return this.state;
    }

    async refreshRealtime() {
      if (!this.device || !this.state) return;
      const rtResp = await this.apiCall({
        endpoint: 'real_time',
        mac: this.device.mac,
        call_back: this.sensorGroups.join(','),
        temp_unitid: '1',
        rainfall_unitid: '12',
      });
      this.state = this.buildState(this.state.rawHistory, rtResp?.data || {});
      this.emitState();
    }

    buildState(hist, rt) {
      // Collect unified sorted numeric timestamps (seconds)
      const tsSet = new Set();
      const addListTs = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        for (const k of Object.keys(obj)) {
          const n = Number(k);
          if (Number.isFinite(n)) tsSet.add(n);
        }
      };

      for (const g of Object.keys(hist)) {
        const grp = hist[g];
        if (!grp || typeof grp !== 'object') continue;
        for (const m of Object.keys(grp)) {
          addListTs(grp[m]?.list);
        }
      }

      const timestamps = Array.from(tsSet).sort((a, b) => a - b);

      const extractSeries = (group, metric, transform) => {
        const node = hist?.[group]?.[metric];
        const list = node?.list || {};
        const unit = node?.unit || '';
        const values = timestamps.map(ts => {
          const raw = list[String(ts)];
          const v = transform ? transform(raw, unit) : toNum(raw);
          return v;
        });
        return { unit, values };
      };

      const series = {
        zones: {},
        solar: extractSeries('solar_and_uvi', 'solar'),
        uvi: extractSeries('solar_and_uvi', 'uvi'),
        rainDaily: extractSeries('rainfall', 'daily'),
        rainRate: extractSeries('rainfall', 'rain_rate'),
        windSpeed: extractSeries('wind', 'wind_speed', convertWindToKmh),
        windGust: extractSeries('wind', 'wind_gust', convertWindToKmh),
        windDir: extractSeries('wind', 'wind_direction'),
        pressure: extractSeries('pressure', 'relative', convertPressureToHpa),
        soil: extractSeries('soil_ch1', 'soilmoisture'),
      };

      const nowSec = Math.floor(Date.now() / 1000);
      let latestReadingTs = 0;

      const zones = ZONES.map(z => {
        const tSeries = extractSeries(z.id, 'temperature').values;
        const hSeries = extractSeries(z.id, 'humidity').values;
        series.zones[z.id] = { temp: tSeries, humidity: hSeries };

        const rtGroup = rt?.[z.id] || {};
        const liveTemp = toNum(rtGroup?.temperature?.value);
        const liveHum = toNum(rtGroup?.humidity?.value);
        const liveFeels = toNum(rtGroup?.feels_like?.value);
        const liveApp = toNum(rtGroup?.app_temp?.value ?? rtGroup?.app_tempin?.value);
        const liveDew = toNum(rtGroup?.dew_point?.value) ?? calcDewPoint(liveTemp, liveHum);
        const readingTs = Number(rtGroup?.temperature?.time || rtGroup?.humidity?.time || 0);
        if (readingTs > latestReadingTs) latestReadingTs = readingTs;

        // Stats over window
        const validTemps = tSeries.filter(v => v !== null);
        const validHums = hSeries.filter(v => v !== null);
        const minTemp = validTemps.length ? Math.min(...validTemps) : liveTemp;
        const maxTemp = validTemps.length ? Math.max(...validTemps) : liveTemp;
        const minHum = validHums.length ? Math.min(...validHums) : liveHum;
        const maxHum = validHums.length ? Math.max(...validHums) : liveHum;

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

        // Signal quality (% non-null in last 24 pts)
        const tail = tSeries.slice(-24);
        const present = tail.filter(v => v !== null).length;
        const signalPct = tail.length ? Math.round((present / tail.length) * 100) : (liveTemp !== null ? 100 : 0);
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
          sparkline: tSeries.filter((_, idx) => idx % Math.max(1, Math.floor(tSeries.length / 48)) === 0),
          online: liveTemp !== null || validTemps.length > 0,
        };
      });

      // Live instruments
      const rtWind = rt?.wind || {};
      const windSpeed = convertWindToKmh(rtWind?.wind_speed?.value, rtWind?.wind_speed?.unit);
      const windGust = convertWindToKmh(rtWind?.wind_gust?.value, rtWind?.wind_gust?.unit);
      const windDir = toNum(rtWind?.wind_direction?.value);
      const windDirAvg = toNum(rtWind?.['10_minute_average_wind_direction']?.value);
      const validGusts = series.windGust.values.filter(v => v !== null);
      const maxGust = validGusts.length ? Math.max(...validGusts) : windGust;

      const rtSolar = rt?.solar_and_uvi || {};
      const solar = toNum(rtSolar?.solar?.value);
      const uvi = toNum(rtSolar?.uvi?.value);
      const validSolar = series.solar.values.filter(v => v !== null);
      const maxSolar = validSolar.length ? Math.max(...validSolar) : solar;
      const validUvi = series.uvi.values.filter(v => v !== null);
      const maxUvi = validUvi.length ? Math.max(...validUvi) : uvi;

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

      const rtRain = rt?.rainfall || {};
      const rain = {
        rate: toNum(rtRain?.rain_rate?.value) ?? 0,
        daily: toNum(rtRain?.daily?.value) ?? 0,
        event: toNum(rtRain?.event?.value) ?? 0,
        hour: toNum(rtRain?.['1_hour']?.value) ?? 0,
        weekly: toNum(rtRain?.weekly?.value) ?? 0,
        monthly: toNum(rtRain?.monthly?.value) ?? 0,
        yearly: toNum(rtRain?.yearly?.value) ?? 0,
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
        rangeId: this.rangeId,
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
      return {
        index: i,
        ts,
        isLive: i === this.state.timestamps.length - 1,
        zones,
        instruments: {
          wind: { speed: windSpeed, gust: windGust, dir: windDir, compass: degToCompass(windDir) },
          solar: { value: solar, uvi, uvMeta: uvInfo(uvi) },
          pressure: { value: pressure },
          rain: { daily: rainDaily, rate: rainRate },
        },
      };
    }

    exportCSV() {
      if (!this.state) return;
      const s = this.state;
      const headers = ['Timestamp', ...s.zones.flatMap(z => [`${z.name} Temp (C)`, `${z.name} RH (%)`]), 'Solar (W/m2)', 'UVI', 'Rain Daily (mm)', 'Rain Rate (mm/h)', 'Wind (km/h)', 'Gust (km/h)', 'Wind Dir (deg)', 'Pressure (hPa)'];
      const rows = [headers.join(',')];
      for (let i = s.timestamps.length - 1; i >= 0; i--) {
        const dt = new Date(s.timestamps[i] * 1000).toISOString();
        const cols = [
          dt,
          ...s.zones.flatMap(z => [s.series.zones[z.id].temp[i] ?? '', s.series.zones[z.id].humidity[i] ?? '']),
          s.series.solar.values[i] ?? '',
          s.series.uvi.values[i] ?? '',
          s.series.rainDaily.values[i] ?? '',
          s.series.rainRate.values[i] ?? '',
          s.series.windSpeed.values[i] ?? '',
          s.series.windGust.values[i] ?? '',
          s.series.windDir.values[i] ?? '',
          s.series.pressure.values[i] ?? '',
        ];
        rows.push(cols.join(','));
      }
      const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `gtl-weather-${s.rangeId}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
    }
  }

  /** Helper: build clean inline SVG sparkline path */
  function buildSparklineSVG(values, color, width = 100, height = 28) {
    const clean = values.map((v, i) => ({ v, i })).filter(p => p.v !== null);
    if (clean.length < 2) return '';
    const min = Math.min(...clean.map(p => p.v));
    const max = Math.max(...clean.map(p => p.v));
    const span = max - min || 1;
    const len = values.length - 1 || 1;
    const pts = clean.map(p => {
      const x = (p.i / len) * width;
      const y = height - 3 - ((p.v - min) / span) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const last = clean[clean.length - 1];
    const lx = ((last.i / len) * width).toFixed(1);
    const ly = (height - 3 - ((last.v - min) / span) * (height - 6)).toFixed(1);
    return `<svg viewBox="0 0 ${width} ${height}" class="sparkline-svg" preserveAspectRatio="none">
      <polyline fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}" />
      <circle cx="${lx}" cy="${ly}" r="2.4" fill="${color}" />
    </svg>`;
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
    if (rangeId === '6h' || rangeId === '24h') {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { weekday: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  global.GTLWeather = {
    ZONES,
    TIME_OPTIONS,
    WeatherEngine,
    degToCompass,
    calcWoodEMC,
    calcDewPoint,
    uvInfo,
    tempToColor,
    formatShortTime,
    formatFullTime,
    formatCompactTime,
    getSolarPosition,
    getTableIndices,
    buildSparklineSVG,
  };
})(window);
