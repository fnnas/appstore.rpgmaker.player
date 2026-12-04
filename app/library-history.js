export function libraryHistory(first, last) {
  const upcoming = Date.now() + 24 * 60 * 60 * 1000;
  const valid = value => Number.isSafeInteger(value) && value >= 1000000000000 && value <= upcoming;
  return {
    ...(valid(first) && (!valid(last) || first <= last) ? { firstPlayedAt: first } : {}),
    ...(valid(last) ? { lastPlayedAt: last } : {})
  };
}
