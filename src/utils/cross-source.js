// Narrow, opt-in inference: an otherwise untyped first device event
// preceding the first WEB IN on the same local day. Never infer an OUT here.
function canReconcileFirstIn({ previous, next, timestamp, dayStart, dayEnd, sameBoundary, maxMinutes = 120 }) {
  const t = +new Date(timestamp);
  return Boolean(next && next.source === 'WEB' && next.punchType === 'IN' &&
    (!previous || (previous.punchType === 'OUT' && +new Date(previous.timestamp) < +dayStart)) &&
    t >= +dayStart && t < +dayEnd && +new Date(next.timestamp) < +dayEnd &&
    +new Date(next.timestamp) > t && +new Date(next.timestamp)-t <= maxMinutes*60000 && sameBoundary);
}
module.exports = { canReconcileFirstIn };
