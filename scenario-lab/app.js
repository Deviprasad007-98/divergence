'use strict';

const el = id => document.getElementById(id);
const horizonButtons = [...document.querySelectorAll('[data-horizon]')];
const countButtons = [...document.querySelectorAll('[data-count]')];
const chart = el('chart');
const frame = el('chart-frame');
const tip = el('chart-tip');
const timeline = el('timeline');
const interactiveControls = ['play', 'reset', 'timeline', 'speed', 'tilt', 'volatility', 'regenerate', 'zoom', 'csv', 'png'];
const horizonInfo = {
  day: { interval: '1-hour', length: '24 hours' },
  week: { interval: '4-hour', length: '7 days' },
  month: { interval: 'Daily', length: '30 days' },
  year: { interval: 'Weekly', length: '52 weeks (364 days)', experimental: true },
};
const state = {
  data: null,
  horizon: 'day',
  paths: [],
  count: 5,
  tilt: 0,
  volatility: 1,
  zoom: 1,
  seed: 286371905,
  progress: 1,
  playing: false,
  animation: 0,
  lastFrame: null,
  hover: null,
  layout: null,
};

const number = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const axisNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const dayStamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const monthStamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', year: '2-digit' });
const dayShort = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const hourStamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const plotFont = '"Cascadia Code", "SFMono-Regular", Consolas, monospace';
const bullish = '#73c9a4';
const bearish = '#e08779';
const mint = '#a4ebc2';
const sand = '#e4cca2';
const pathColors = [sand, '#b6a5d0', '#e2a78d', '#8ebbdc', '#d4dc90'];
const zReference = 1.2815515655446004;
const fullPlaybackMs = 11500;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const price = value => `$${number.format(value)}`;
const fullStamp = value => `${dayStamp.format(value)} · ${hourStamp.format(value)} UTC`;
const shortStamp = value => `${dayShort.format(value)} ${hourStamp.format(value)} UTC`;

function current() {
  return state.data?.horizons[state.horizon];
}

function updateRange(input) {
  const percent = 100 * (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.style.setProperty('--fill', `${percent}%`);
}

function seededRandom(seed) {
  let value = seed;
  return () => {
    value = (value + 0x6D2B79F5) | 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function standardNormal(random) {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

function generatePaths() {
  const market = current();
  const intervalSeeds = { day: 8121, week: 7316, month: 1709, year: 5043 };
  const persistence = .89;
  const innovationScale = Math.sqrt(1 - persistence ** 2);

  state.paths = Array.from({ length: state.count }, (_, index) => {
    const random = seededRandom(state.seed ^ intervalSeeds[state.horizon] ^ Math.imul(index + 1, 0x9e3779b9));
    let latent = standardNormal(random);
    const values = market.forecast.map((point, lead) => {
      if (lead > 0) latent = persistence * latent + innovationScale * standardNormal(random);
      const z = clamp(latent * state.volatility + state.tilt, -2.6, 2.6);
      const tail = z < 0 ? point.q10 : point.q90;
      const logDistance = Math.abs(Math.log(tail / point.q50));
      return point.q50 * Math.exp((z / zReference) * logDistance);
    });
    return [market.last_close, ...values];
  });
  el('seed-value').textContent = String(state.seed);
}

function temporalPosition(market) {
  return market.origin + state.progress * (market.end - market.origin);
}

function updateTimeline() {
  const market = current();
  const time = temporalPosition(market);
  timeline.value = String(Math.round(state.progress * Number(timeline.max)));
  timeline.setAttribute('aria-valuetext', fullStamp(time));
  updateRange(timeline);
  el('timeline-date').textContent = shortStamp(time);
  el('timeline-total').textContent = `${Math.round(state.progress * 100)}%`;
}

function updateStats() {
  const market = current();
  const info = horizonInfo[state.horizon];
  const lastForecast = market.forecast.at(-1);
  const change = 100 * (lastForecast.q50 / market.last_close - 1);
  el('snapshot-date').dateTime = market.as_of;
  el('snapshot-date').textContent = fullStamp(market.origin);
  el('interval-label').textContent = `BTC/USDT · ${info.interval}`;
  el('spot-value').textContent = price(market.last_close);
  el('median-value').textContent = price(lastForecast.q50);
  el('change-value').textContent = `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(2)}%`;
  el('change-value').className = change > 0 ? 'positive' : change < 0 ? 'negative' : '';
  el('method-window').textContent = `${info.length}${info.experimental ? ' · Experimental long horizon' : ''}. Forecast through ${fullStamp(market.end)}. ${market.methodology || ''}`;
  el('window-length').textContent = info.experimental ? `${info.length} · Experimental` : info.length;
  el('window-length').title = `Forecast ends ${fullStamp(market.end)}`;
  el('snapshot-age').textContent = snapshotAge(market.origin);
  chart.setAttribute('aria-label', `Bitcoin ${info.interval.toLowerCase()} candles and ${info.length} forecast. Last spot close ${price(market.last_close)}. Forecast end median ${price(lastForecast.q50)}.`);
}

function snapshotAge(origin) {
  const hours = Math.floor((Date.now() - origin) / 3600000);
  if (hours < 0) return 'Fixed snapshot';
  if (hours === 0) return 'Snapshot age <1 hour';
  if (hours < 24) return `Snapshot age ${hours}h`;
  return `Snapshot age ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function setHorizon(horizon) {
  if (!state.data?.horizons[horizon]) return;
  setPlaying(false);
  state.horizon = horizon;
  state.progress = 1;
  clearHover(false);
  horizonButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.horizon === horizon)));
  generatePaths();
  updateStats();
  updateTimeline();
  draw();
}

function setPlaying(playing) {
  cancelAnimationFrame(state.animation);
  state.playing = playing;
  state.lastFrame = null;
  const label = playing ? 'Pause forecast' : 'Play forecast';
  el('play').setAttribute('aria-label', label);
  el('play').title = label;
  el('play-icon').setAttribute('href', playing ? '#icon-pause' : '#icon-play');
  if (playing) {
    clearHover(false);
    if (state.progress >= 1) setProgress(0);
    state.animation = requestAnimationFrame(animate);
  }
}

function animate(now) {
  if (!state.playing) return;
  const delta = state.lastFrame === null ? 0 : Math.min(now - state.lastFrame, 100);
  state.lastFrame = now;
  setProgress(state.progress + delta * Number(el('speed').value) / fullPlaybackMs);
  if (state.progress >= 1) {
    setPlaying(false);
    el('interaction-status').textContent = 'Playback complete.';
    return;
  }
  state.animation = requestAnimationFrame(animate);
}

function setProgress(value) {
  state.progress = clamp(value, 0, 1);
  updateTimeline();
  draw();
}

function paint(ctx, width, height, withHover = true) {
  ctx.fillStyle = '#0b1814';
  ctx.fillRect(0, 0, width, height);
  const market = current();
  if (!market || width < 140 || height < 130) return null;

  const visibleCount = Math.max(12, Math.ceil(market.history.length / state.zoom));
  const history = market.history.slice(-visibleCount);
  const forecast = market.forecast;
  const values = [market.last_close, ...history.flatMap(candle => [candle.low, candle.high]), ...forecast.flatMap(point => [point.q10, point.q90]), ...state.paths.flat()];
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const range = Math.max(maxValue - minValue, maxValue * .004);
  const min = Math.max(0, minValue - .1 * range);
  const max = maxValue + .11 * range;

  const compact = width < 495;
  const left = compact ? 9 : 14;
  const top = 37;
  const right = width - (compact ? 56 : 77);
  const bottom = height - 35;
  const start = history[0].time - market.step_ms * .65;
  const end = market.end + market.step_ms * .55;
  const x = time => left + (time - start) * (right - left) / (end - start);
  const y = value => bottom - (value - min) * (bottom - top) / (max - min);
  const originX = x(market.origin);
  const playX = x(temporalPosition(market));
  const candleWidth = clamp((x(start + market.step_ms) - left) * .68, 1.1, 12);
  const area = { left, right, top, bottom, originX, history, forecast, x, y };

  ctx.fillStyle = '#10241b';
  ctx.fillRect(originX, 0, right - originX, bottom);
  drawGrid(ctx, area, min, max, width, height, compact);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top - 4, right - left, bottom - top + 4);
  ctx.clip();

  drawForecast(ctx, market, area);
  history.forEach(candle => drawCandle(ctx, candle, x, y, candleWidth));
  drawPaths(ctx, market, area, playX);
  drawVertical(ctx, originX, top, bottom, '#81968a', [4, 5]);
  if (state.progress > 0 && state.progress < 1) drawVertical(ctx, playX, top, bottom, '#dfc29c99', [3, 4]);

  const selected = withHover ? state.hover : null;
  if (selected) {
    const px = x(selected.point.time);
    const py = y(selected.type === 'history' ? selected.point.close : selected.point.q50);
    drawVertical(ctx, px, top, bottom, '#d6e2d8b3', [3, 4]);
    ctx.beginPath();
    ctx.arc(px, py, 4, 0, 2 * Math.PI);
    ctx.fillStyle = '#e0f3e7';
    ctx.fill();
    ctx.strokeStyle = '#133126';
    ctx.stroke();
    if (selected.pathIndex >= 0 && selected.point.time <= temporalPosition(market)) {
      const pathPrice = state.paths[selected.pathIndex][selected.pathStep];
      ctx.beginPath();
      ctx.arc(px, y(pathPrice), 3.7, 0, 2 * Math.PI);
      ctx.fillStyle = pathColors[selected.pathIndex % pathColors.length];
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();

  const labels = [
    { text: compact ? 'SPOT' : 'SPOT HISTORY', x: left + 2, fill: '#b2c3b9' },
    { text: compact ? 'MODEL' : 'MODEL FORECAST', x: Math.min(originX + 10, right - (compact ? 34 : 94)), fill: '#add8c0' },
  ];
  ctx.font = `600 ${compact ? 11 : 12}px ${plotFont}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  labels.forEach(label => {
    if (label.x + ctx.measureText(label.text).width > right) return;
    ctx.fillStyle = label.fill;
    ctx.fillText(label.text, label.x, 21);
  });
  if (!compact) {
    ctx.fillStyle = '#a6b8ad';
    ctx.textAlign = 'right';
    ctx.fillText('USDT', width - 10, 21);
  }
  return area;
}

function niceStep(target) {
  const power = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 2.5, 5, 10].find(value => power * value >= target) * power;
}

function axisPrice(value, step, compact) {
  if (compact && value >= 1000) return `${(value / 1000).toFixed(step >= 1000 ? 0 : 1)}k`;
  return (step < 1 ? number : axisNumber).format(value);
}

function drawGrid(ctx, area, min, max, width, height, compact) {
  const { left, right, top, bottom, history, forecast, x, y } = area;
  const step = niceStep((max - min) / (compact ? 5 : 6));
  ctx.font = `${compact ? 12 : 13}px ${plotFont}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  for (let tick = Math.ceil(min / step) * step; tick < max; tick += step) {
    const py = Math.round(y(tick)) + .5;
    if (py < top + 7 || py > bottom - 6) continue;
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.strokeStyle = '#263f34';
    ctx.stroke();
    ctx.fillStyle = '#aec0b5';
    ctx.fillText(axisPrice(tick, step, compact), width - 10, py);
  }

  const first = history[0].time;
  const duration = forecast.at(-1).time - first;
  const formatTick = time => {
    if (state.horizon === 'year') return monthStamp.format(time);
    if (state.horizon === 'day' && (!compact || duration < 84 * 3600000)) {
      return `${dayShort.format(time)} ${hourStamp.format(time)}`;
    }
    return dayShort.format(time);
  };
  const steps = compact ? 4 : width > 790 ? 8 : 6;
  const interval = current().step_ms;
  let previousLabelEnd = left - 10;
  for (let i = 0; i <= steps; i++) {
    const time = first + Math.round(i * duration / steps / interval) * interval;
    const px = x(time);
    const label = formatTick(time);
    const half = ctx.measureText(label).width / 2;
    const textX = clamp(px, left + half, right - half);
    if (textX - half < previousLabelEnd + 7) continue;
    previousLabelEnd = textX + half;
    drawVertical(ctx, px, top, bottom, '#1e3329');
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a5b8ad';
    ctx.fillText(label, textX, height - 15);
  }
  ctx.strokeStyle = '#2a4238';
  ctx.beginPath();
  ctx.moveTo(left, bottom + .5);
  ctx.lineTo(right + .5, bottom + .5);
  ctx.lineTo(right + .5, 0);
  ctx.stroke();
}

function drawVertical(ctx, x, start, end, color, dash = []) {
  const px = Math.round(x) + .5;
  ctx.beginPath();
  ctx.setLineDash(dash);
  ctx.lineWidth = 1;
  ctx.strokeStyle = color;
  ctx.moveTo(px, start);
  ctx.lineTo(px, end);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawCandle(ctx, candle, x, y, width) {
  const px = x(candle.time);
  const high = y(candle.high);
  const low = y(candle.low);
  const open = y(candle.open);
  const close = y(candle.close);
  const color = candle.close >= candle.open ? bullish : bearish;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, high);
  ctx.lineTo(px, low);
  ctx.stroke();
  ctx.fillRect(px - width / 2, Math.min(open, close), width, Math.max(1.2, Math.abs(open - close)));
}

function drawForecast(ctx, market, area) {
  const { originX, forecast, x, y } = area;
  const yClose = y(market.last_close);
  const areaFill = ctx.createLinearGradient(originX, 0, area.right, 0);
  areaFill.addColorStop(0, '#79cba324');
  areaFill.addColorStop(1, '#72c79842');
  ctx.beginPath();
  ctx.moveTo(originX, yClose);
  forecast.forEach(point => ctx.lineTo(x(point.time), y(point.q90)));
  for (let i = forecast.length - 1; i >= 0; i--) ctx.lineTo(x(forecast[i].time), y(forecast[i].q10));
  ctx.closePath();
  ctx.fillStyle = areaFill;
  ctx.fill();
  for (const field of ['q10', 'q90']) {
    ctx.beginPath();
    ctx.moveTo(originX, yClose);
    forecast.forEach(point => ctx.lineTo(x(point.time), y(point[field])));
    ctx.strokeStyle = '#80c6a366';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(originX, yClose);
  forecast.forEach(point => ctx.lineTo(x(point.time), y(point.q50)));
  ctx.strokeStyle = mint;
  ctx.lineWidth = 2;
  ctx.stroke();
  const last = forecast.at(-1);
  ctx.beginPath();
  ctx.arc(x(last.time), y(last.q50), 3.2, 0, 2 * Math.PI);
  ctx.fillStyle = mint;
  ctx.fill();
}

function drawPaths(ctx, market, area, playX) {
  if (state.progress <= 0) return;
  const { originX, forecast, x, y, top, bottom } = area;
  ctx.save();
  ctx.beginPath();
  ctx.rect(originX, top - 5, playX - originX + 1, bottom - top + 5);
  ctx.clip();
  ctx.lineWidth = state.count === 1 ? 1.8 : 1.1;
  ctx.globalAlpha = state.count > 5 ? .49 : .77;
  ctx.setLineDash([4, 3]);
  state.paths.forEach((path, index) => {
    ctx.beginPath();
    ctx.moveTo(originX, y(market.last_close));
    forecast.forEach((point, step) => ctx.lineTo(x(point.time), y(path[step + 1])));
    ctx.strokeStyle = pathColors[index % pathColors.length];
    ctx.stroke();
  });
  ctx.restore();
}

function draw() {
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  if (!width || !height) return;
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  const bufferWidth = Math.round(width * ratio);
  const bufferHeight = Math.round(height * ratio);
  if (chart.width !== bufferWidth || chart.height !== bufferHeight) {
    chart.width = bufferWidth;
    chart.height = bufferHeight;
  }
  const ctx = chart.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  state.layout = paint(ctx, width, height);
  if (state.hover && state.layout) positionTooltip();
}

function closestPoint(target, first, second) {
  const candidates = target <= first.at(-1).time ? first : second;
  let low = 0;
  let high = candidates.length - 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (candidates[mid].time > target) high = mid;
    else low = mid;
  }
  const point = target - candidates[low].time <= candidates[high].time - target ? candidates[low] : candidates[high];
  if (candidates === second && target - first.at(-1).time < point.time - target) {
    return { point: first.at(-1), type: 'history' };
  }
  return { point, type: candidates === first ? 'history' : 'forecast' };
}

function showHover(point, type, announce = false, mouseY = null) {
  let pathIndex = -1;
  let pathStep = -1;
  if (type === 'forecast' && point.time <= temporalPosition(current())) {
    pathStep = state.layout.forecast.indexOf(point) + 1;
    pathIndex = mouseY === null ? 0 : nearestPath(pathStep, mouseY);
  }
  if (!announce && state.hover?.point === point && state.hover?.pathIndex === pathIndex) return;
  state.hover = { point, type, pathIndex, pathStep };
  const title = type === 'history' ? 'Binance Spot candle' : 'TimesFM 2.5 forecast';
  const rows = type === 'history'
    ? [['Open', price(point.open)], ['High', price(point.high)], ['Low', price(point.low)], ['Close', price(point.close)], ['Volume', `${number.format(point.volume)} BTC`]]
    : [['P10', price(point.q10)], ['Median', price(point.q50)], ['P90', price(point.q90)]];
  if (pathIndex >= 0) rows.push([`Path ${pathIndex + 1}`, price(state.paths[pathIndex][pathStep])]);
  const label = document.createElement('strong');
  label.textContent = fullStamp(point.time);
  const subtitle = document.createElement('small');
  subtitle.textContent = title;
  const table = document.createElement('dl');
  rows.forEach(([field, value]) => {
    const term = document.createElement('dt');
    term.textContent = field;
    const detail = document.createElement('dd');
    detail.textContent = value;
    table.append(term, detail);
  });
  tip.replaceChildren(label, subtitle, table);
  tip.hidden = false;
  if (announce) el('chart-readout').textContent = `${label.textContent}. ${title}. ${rows.map(([field, value]) => `${field} ${value}`).join(', ')}.`;
  draw();
}

function nearestPath(step, mouseY) {
  let nearest = -1;
  let distance = Infinity;
  state.paths.forEach((path, index) => {
    const difference = Math.abs(state.layout.y(path[step]) - mouseY);
    if (difference < distance) {
      nearest = index;
      distance = difference;
    }
  });
  return nearest;
}

function positionTooltip() {
  if (tip.hidden) return;
  const { x, originX, top } = state.layout;
  const px = x(state.hover.point.time);
  let left = px > originX - 15 ? px - tip.offsetWidth - 11 : px + 11;
  if (left < 5) left = px + 11;
  tip.style.left = `${clamp(left, 5, chart.clientWidth - tip.offsetWidth - 5)}px`;
  tip.style.top = `${top + 4}px`;
}

function clearHover(redraw = true) {
  state.hover = null;
  tip.hidden = true;
  if (redraw) draw();
}

function inspectPointer(event) {
  if (!state.layout) return;
  const { history, forecast, left, right, x } = state.layout;
  const bounds = chart.getBoundingClientRect();
  const px = event.clientX - bounds.left;
  if (px < left || px > right) {
    if (state.hover) clearHover();
    return;
  }
  const first = history[0].time;
  const last = forecast.at(-1).time;
  const target = first + (px - x(first)) / (x(last) - x(first)) * (last - first);
  const { point, type } = closestPoint(target, history, forecast);
  showHover(point, type, false, event.clientY - bounds.top);
}

function inspectKeyboard(event) {
  if (event.key === 'Escape') {
    clearHover();
    return;
  }
  if (!state.layout || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const { history, forecast } = state.layout;
  const points = [...history, ...forecast];
  const previous = points.indexOf(state.hover?.point);
  const step = event.key === 'ArrowLeft' ? -1 : 1;
  let index = previous < 0 ? history.length - 1 : clamp(previous + step, 0, points.length - 1);
  if (event.key === 'Home') index = 0;
  if (event.key === 'End') index = points.length - 1;
  showHover(points[index], index < history.length ? 'history' : 'forecast', true);
}

function isPrice(value) {
  return Number.isFinite(value) && value > 0;
}

function validTimes(series, step) {
  return series.every((point, index) => Number.isFinite(point.time) && (index === 0 || point.time - series[index - 1].time === step));
}

function decodeHorizon(horizon) {
  if (!horizon || !Array.isArray(horizon.history) || !Array.isArray(horizon.forecast)) return null;
  const { step_ms: step } = horizon;
  if (!Number.isSafeInteger(step) || step <= 0 || !isPrice(horizon.last_close)) return null;
  const origin = Date.parse(horizon.as_of);
  const end = Date.parse(horizon.horizon_end);
  const history = horizon.history.map(point => ({ ...point, time: Date.parse(point?.t) }));
  const forecast = horizon.forecast.map(point => ({ ...point, time: Date.parse(point?.t) }));
  if (!history.length || !forecast.length || forecast[0].time !== origin + step || forecast.at(-1).time !== end) return null;
  if (history.at(-1).time !== origin || history.at(-1).close !== horizon.last_close) return null;
  if (!validTimes(history, step) || !validTimes(forecast, step)) return null;
  if (history.some(point => ![point.open, point.high, point.low, point.close].every(isPrice) || !Number.isFinite(point.volume) || point.volume < 0 || point.low > Math.min(point.open, point.close) || point.high < Math.max(point.open, point.close))) return null;
  if (forecast.some(point => ![point.q10, point.q50, point.q90, point.point].every(isPrice) || point.q10 > point.q50 || point.q50 > point.q90)) return null;
  return { ...horizon, history, forecast, origin, end };
}

async function loadMarket() {
  el('message-heading').textContent = 'Loading market snapshot';
  el('message-detail').textContent = 'Retrieving Bitcoin candles and model forecasts.';
  el('retry-button').hidden = true;
  el('chart-message').hidden = false;
  el('snapshot-date').textContent = 'Loading…';
  try {
    const response = await fetch('./data/market.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Snapshot request returned HTTP ${response.status}`);
    const market = await response.json();
    if (market.source !== 'Binance Spot' || !String(market.model).includes('timesfm-2.5')) throw new Error('Snapshot attribution is invalid');
    const horizons = Object.fromEntries(Object.keys(horizonInfo).map(key => [key, decodeHorizon(market.horizons?.[key])]));
    const available = Object.keys(horizons).filter(key => horizons[key]);
    if (!available.length) throw new Error('No usable horizons in market snapshot');
    state.data = { ...market, horizons };
    horizonButtons.forEach(button => {
      const supported = available.includes(button.dataset.horizon);
      button.disabled = !supported;
      if (!supported) button.title = 'This forecast horizon is unavailable';
    });
    [...interactiveControls.map(el), ...countButtons].forEach(control => { control.disabled = false; });
    setHorizon(available[0]);
    if (Number.isFinite(Date.parse(market.generated_at))) {
      el('generated-at').textContent = `Snapshot generated ${fullStamp(Date.parse(market.generated_at))}.`;
    }
    el('chart-message').hidden = true;
  } catch (error) {
    console.error('Divergence market snapshot failed to load.', error);
    state.data = null;
    [...horizonButtons, ...countButtons, ...interactiveControls.map(el)].forEach(control => { control.disabled = true; });
    draw();
    el('message-heading').textContent = 'Market snapshot unavailable';
    el('message-detail').textContent = 'The Bitcoin candles and forecast could not be loaded. Try refreshing the snapshot.';
    el('snapshot-date').textContent = 'Unavailable';
    el('retry-button').hidden = false;
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveCsv() {
  const market = current();
  const metadata = ['data_source', 'model', 'horizon', 'as_of_utc', 'seed', 'tilt', 'volatility', 'kind'];
  const header = ['time_utc', 'spot_close_usdt', 'q10_usdt', 'median_usdt', 'q90_usdt', 'point_usdt', ...state.paths.map((_, index) => `illustrative_path_${index + 1}_usdt`), ...metadata];
  const setup = [state.data.source, state.data.model, state.horizon, market.as_of, state.seed, state.tilt, state.volatility];
  const origin = [market.as_of, market.last_close, '', '', '', '', ...state.paths.map(path => path[0]), ...setup, 'observed_anchor'];
  const steps = market.forecast.map((point, index) => [point.t, '', point.q10, point.q50, point.q90, point.point, ...state.paths.map(path => path[index + 1].toFixed(8)), ...setup, 'forecast_and_illustrative_paths']);
  const content = [header, origin, ...steps].map(row => row.join(',')).join('\r\n') + '\r\n';
  download(new Blob([content], { type: 'text/csv;charset=utf-8' }), `divergence-btc-${state.horizon}-${state.seed}.csv`);
  el('interaction-status').textContent = 'Scenario CSV download started.';
}

function savePng() {
  const market = current();
  const filename = `divergence-btc-${state.horizon}-${state.seed}.png`;
  const canvas = document.createElement('canvas');
  const chartWidth = 1200;
  const chartHeight = 540;
  const inset = 24;
  canvas.width = 2 * (chartWidth + inset * 2);
  canvas.height = 2 * (chartHeight + 136);
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.fillStyle = '#10201a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = mint;
  ctx.font = `600 15px ${plotFont}`;
  ctx.fillText('DIVERGENCE / SCENARIO LAB', inset, 27);
  ctx.font = '650 25px system-ui, sans-serif';
  ctx.fillStyle = '#f1f1e7';
  const info = horizonInfo[state.horizon];
  ctx.fillText(`Bitcoin / USDT · ${info.length}${info.experimental ? ' · Experimental' : ''}`, inset, 61);
  ctx.font = `14px ${plotFont}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#bdcdc3';
  ctx.fillText(`Binance Spot · TimesFM 2.5 · As of ${fullStamp(market.origin)}`, chartWidth + inset, 56);
  ctx.save();
  ctx.translate(inset, 83);
  paint(ctx, chartWidth, chartHeight, false);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.font = `14px ${plotFont}`;
  ctx.fillStyle = mint;
  ctx.fillText('Solid line / Forecast median    Shaded band / Model P10–P90', inset, chartHeight + 106);
  ctx.fillStyle = sand;
  ctx.fillText(`Dashed lines / Illustrative paths · not calibrated probabilities    Seed ${state.seed}`, inset, chartHeight + 126);
  canvas.toBlob(blob => {
    if (!blob) {
      el('interaction-status').textContent = 'Chart PNG could not be created.';
      return;
    }
    download(blob, filename);
    el('interaction-status').textContent = 'Chart PNG download started.';
  }, 'image/png');
}

function pathControl(id, field, update) {
  el(id).addEventListener('input', event => {
    const input = event.currentTarget;
    state[field] = input.valueAsNumber;
    input.setAttribute('aria-valuetext', update(state[field]));
    updateRange(input);
    clearHover(false);
    generatePaths();
    draw();
  });
}

horizonButtons.forEach(button => button.addEventListener('click', () => setHorizon(button.dataset.horizon)));
countButtons.forEach(button => button.addEventListener('click', () => {
  state.count = Number(button.dataset.count);
  countButtons.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  clearHover(false);
  generatePaths();
  draw();
}));

el('about-button').addEventListener('click', () => el('about-dialog').showModal());
el('retry-button').addEventListener('click', loadMarket);
el('play').addEventListener('click', () => setPlaying(!state.playing));
el('reset').addEventListener('click', () => {
  setPlaying(false);
  clearHover(false);
  setProgress(0);
});
timeline.addEventListener('input', () => {
  setPlaying(false);
  setProgress(timeline.valueAsNumber / Number(timeline.max));
});
el('regenerate').addEventListener('click', () => {
  state.seed = crypto.getRandomValues(new Uint32Array(1))[0];
  clearHover(false);
  generatePaths();
  el('interaction-status').textContent = `Regenerated ${state.count} illustrative ${state.count === 1 ? 'path' : 'paths'} with seed ${state.seed}.`;
  draw();
});
pathControl('tilt', 'tilt', value => {
  const output = el('tilt-value');
  output.classList.toggle('negative', value < 0);
  output.textContent = value === 0 ? 'Neutral' : `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}`;
  return value === 0 ? 'Neutral' : `${value < 0 ? 'Bearish' : 'Bullish'} ${Math.abs(value).toFixed(1)}`;
});
pathControl('volatility', 'volatility', value => {
  const label = `${value.toFixed(2).replace(/0$/, '')}×`;
  el('volatility-value').textContent = label;
  return label;
});
el('zoom').addEventListener('input', event => {
  const input = event.currentTarget;
  state.zoom = input.valueAsNumber;
  const label = `${state.zoom}×`;
  el('zoom-value').textContent = label;
  input.setAttribute('aria-valuetext', label);
  updateRange(input);
  clearHover();
});
el('csv').addEventListener('click', saveCsv);
el('png').addEventListener('click', savePng);
chart.addEventListener('pointermove', inspectPointer);
chart.addEventListener('pointerdown', inspectPointer);
chart.addEventListener('pointerleave', () => clearHover());
chart.addEventListener('keydown', inspectKeyboard);
chart.addEventListener('blur', () => clearHover());
new ResizeObserver(draw).observe(frame);
['timeline', 'tilt', 'volatility', 'zoom'].map(el).forEach(updateRange);
loadMarket();
