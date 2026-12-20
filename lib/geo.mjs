// Lightweight zero-dependency Client IP, Geo/ISP lookup (cached), and User-Agent parser

const geoCache = new Map();
const MAX_CACHE = 500;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export function extractClientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  const real = req.headers['x-real-ip'];
  const fwd = req.headers['x-forwarded-for'];
  let ip = '';
  if (typeof cf === 'string' && cf.trim()) ip = cf.trim();
  else if (typeof fwd === 'string' && fwd.trim()) ip = fwd.split(',')[0].trim();
  else if (typeof real === 'string' && real.trim()) ip = real.trim();
  else ip = req.socket?.remoteAddress || '';
  return ip.replace(/^::ffff:/, '').trim();
}

export function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return true;
  if (/^(fc|fd|fe80)/i.test(ip)) return true;
  return false;
}

function decodeHeaderVal(val) {
  if (!val || typeof val !== 'string') return '';
  try {
    return decodeURIComponent(val).trim();
  } catch {
    return val.trim();
  }
}

export function parseUserAgent(ua = '') {
  const s = String(ua || '');
  let device = '桌面';
  if (/iPad|Tablet|PlayBook|Silk/i.test(s)) device = '平板';
  else if (/Mobile|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(s)) device = '手机';

  let os = '未知';
  if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = '未知';
  if (/MicroMessenger/i.test(s)) browser = '微信';
  else if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s) && !/Edg\//i.test(s)) browser = 'Chrome';
  else if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) browser = 'Safari';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/curl|bot|spider|crawl/i.test(s)) browser = 'Bot/CLI';

  return { device, os, browser };
}

export async function lookupGeoAndIsp(req, ip) {
  const vercelCountry = decodeHeaderVal(req.headers['x-vercel-ip-country']);
  const vercelRegion = decodeHeaderVal(req.headers['x-vercel-ip-country-region']);
  const vercelCity = decodeHeaderVal(req.headers['x-vercel-ip-city']);

  if (isPrivateIp(ip)) {
    return {
      country: vercelCountry || '本地',
      region: vercelRegion || 'Local',
      city: vercelCity || '',
      isp: 'Localhost',
    };
  }

  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.data;
  }

  let data = {
    country: vercelCountry || '',
    region: vercelRegion || '',
    city: vercelCity || '',
    isp: '',
  };

  try {
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?lang=zh-CN&fields=status,country,regionName,city,isp,org`,
      { signal: AbortSignal.timeout(1800) }
    );
    if (res.ok) {
      const json = await res.json();
      if (json.status === 'success') {
        data = {
          country: json.country || vercelCountry || '',
          region: json.regionName || vercelRegion || '',
          city: json.city || vercelCity || '',
          isp: json.isp || json.org || '',
        };
      }
    }
  } catch {
    // Gracefully keep Vercel Geo headers if external lookup times out
  }

  if (geoCache.size >= MAX_CACHE) {
    const firstKey = geoCache.keys().next().value;
    if (firstKey) geoCache.delete(firstKey);
  }
  geoCache.set(ip, { at: Date.now(), data });
  return data;
}
