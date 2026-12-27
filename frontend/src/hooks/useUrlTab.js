import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useChapterFrame } from '../components/chapterFrame.js';

/**
 * 1.5.158: the open tab of a page stands in the address (?view=…), so reloading keeps it, Back returns to the
 * tab before and a link leads to it. Drop-in for useState: const [tab, setTab] = useUrlTab('network', keys).
 *  - The first tab leaves the address clean. An unknown value shows the first tab.
 *  - selectTab() of the dashboards replaces the whole query, so another page starts with its first tab.
 *  - Inside an embedded window several pages share one address: there it is a plain state.
 */
export default function useUrlTab(fallback, allowed = null, param = 'view') {
  const framed = !!useChapterFrame();
  const [searchParams, setSearchParams] = useSearchParams();
  const known = (value) => (value && (!allowed || allowed.includes(value)) ? value : fallback);
  const inUrl = framed ? '' : searchParams.get(param) || '';
  const [tab, setTabState] = useState(() => known(inUrl));
  const lastUrl = useRef(inUrl);
  useEffect(() => {
    if (framed || lastUrl.current === inUrl) return;
    lastUrl.current = inUrl;
    setTabState(known(inUrl));
  });
  const setTab = useCallback((next) => {
    setTabState(next);
    if (framed) return;
    const value = next === fallback ? '' : String(next);
    // the address bar is ahead of searchParams while the router still renders the last change
    const params = new URLSearchParams(window.location.search);
    if ((params.get(param) || '') === value) return;
    if (value) params.set(param, value); else params.delete(param);
    setSearchParams(params);
  }, [framed, fallback, param, setSearchParams]);
  return [tab, setTab];
}
