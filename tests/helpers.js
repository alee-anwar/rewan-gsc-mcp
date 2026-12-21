// A fake googleapis client. Each method records its call and returns canned data,
// or throws the given error, so tests never touch the network.
export function mockClient({ data = {}, error } = {}) {
  const calls = [];
  const method = (name) => async (params) => {
    calls.push({ name, params });
    if (error) throw error;
    return { data: data[name] ?? {} };
  };
  return {
    calls,
    sites: { list: method('sites.list') },
    searchanalytics: { query: method('searchanalytics.query') },
    sitemaps: { list: method('sitemaps.list') },
    urlInspection: { index: { inspect: method('urlInspection.index.inspect') } },
  };
}

// Shaped like a GaxiosError: a status plus a message that must never reach the user.
export function googleError(status) {
  const err = new Error(`Raw Google text: robot-account@example-project.iam.gserviceaccount.com lacks access`);
  err.status = status;
  return err;
}
