import { useCallback, useEffect, useState } from 'react';
import { presetRange, rangeKey } from '../analytics/analyticsDateRange.js';
import { dashboardRequest } from './dashboardApi.js';

const initialRange = { ...presetRange(), interval: 'daily' };

export function useDashboardData(token, onLogout) {
  const [range, setRange] = useState(initialRange);
  const [preset, setPreset] = useState('last30');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [lastGood, setLastGood] = useState(null);
  const key = rangeKey(range);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    dashboardRequest(range, token, controller.signal).then((value) => {
      if (!controller.signal.aborted) { setLastGood(value); setResult({ key, revision, value, error: null }); }
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ key, revision, value: null, error });
    });
    return () => controller.abort();
  }, [token, onLogout, range, key, revision]);
  const apply = useCallback((next, nextPreset) => { setRange(next); setPreset(nextPreset); }, []);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const settled = result?.key === key && result?.revision === revision;
  return { range, preset, apply, refresh, data: settled ? result.value : null,
    error: settled ? result.error : null, loading: Boolean(token) && !settled,
    stale: Boolean(lastGood) && (!settled || Boolean(result?.error)), lastData: lastGood };
}
