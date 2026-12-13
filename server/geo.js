/**
 * GPS 坐标系转换（WGS-84 <-> GCJ-02）与电子围栏核验（圆形半径 + 自定义多边形）
 */

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

function outOfChina(lat, lng) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

function wgs84ToGcj02(lat, lng) {
  if (outOfChina(lat, lng)) return { lat, lng };
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return { lat: lat + dLat, lng: lng + dLng };
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// 射线法判断点是否在多边形围栏内 (polygon: [[lat, lng], ...])
function pointInPolygon(lat, lng, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = Number(polygon[i][0]);
    const yi = Number(polygon[i][1]);
    const xj = Number(polygon[j][0]);
    const yj = Number(polygon[j][1]);
    const intersect = yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * 校验坐标是否在项目点围栏内
 * @param {object} site - { fenceType: 'circle'|'polygon', lat, lng, radiusMeters, polygon: [[lat,lng],...] }
 * @param {number} rawLat
 * @param {number} rawLng
 * @param {string} coordType - 'gcj02' | 'wgs84'
 */
function checkFence(site, rawLat, rawLng, coordType = 'gcj02') {
  const latNum = Number(rawLat);
  const lngNum = Number(rawLng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum) || (latNum === 0 && lngNum === 0)) {
    return { valid: false, inFence: false, distanceMeters: -1, reason: '未获取到有效 GPS 定位坐标' };
  }
  const pt = coordType === 'wgs84' ? wgs84ToGcj02(latNum, lngNum) : { lat: latNum, lng: lngNum };
  const centerLat = Number(site.lat) || 0;
  const centerLng = Number(site.lng) || 0;
  const distanceMeters = haversineMeters(pt.lat, pt.lng, centerLat, centerLng);

  if (site.fenceType === 'polygon' && Array.isArray(site.polygon) && site.polygon.length >= 3) {
    const inside = pointInPolygon(pt.lat, pt.lng, site.polygon);
    return {
      valid: true,
      inFence: inside,
      lat: pt.lat,
      lng: pt.lng,
      distanceMeters,
      reason: inside ? '位于多边形电子围栏内' : `位于多边形电子围栏外（距中心约 ${distanceMeters} 米）`,
    };
  }

  const radius = Math.max(20, Number(site.radiusMeters) || 300);
  const inside = distanceMeters <= radius;
  return {
    valid: true,
    inFence: inside,
    lat: pt.lat,
    lng: pt.lng,
    distanceMeters,
    reason: inside
      ? `已在打卡范围内（距中心 ${distanceMeters} 米，允许 ${radius} 米）`
      : `超出电子围栏范围（距中心 ${distanceMeters} 米，允许 ${radius} 米）`,
  };
}

module.exports = {
  wgs84ToGcj02,
  haversineMeters,
  pointInPolygon,
  checkFence,
};
