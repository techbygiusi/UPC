import { useEffect, useRef, useState } from 'react';
import { homeBoardApi, getErrorMessage } from '../../services/api';

// 1.5.158: loads the start page and refreshes it every 20 seconds while the tab is visible.
// key: share key of the public link, '' for the signed in account.
export default function useHomeBoard(key = '') {
  const [state, setState] = useState({ board: null, error: '', code: '' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    let gone = false;
    const load = async () => {
      if (gone || document.hidden) return;
      try {
        const response = await (key ? homeBoardApi.link(key) : homeBoardApi.get());
        if (alive.current) setState({ board: response.data.board, error: '', code: '' });
      } catch (error) {
        const code = error?.response?.data?.code || '';
        // a link that is not shared or a switched off page: no more requests
        if (['HOME_BOARD_LINK', 'HOME_BOARD_OFF'].includes(code)) gone = true;
        if (alive.current) setState((current) => ({ board: code ? null : current.board, error: getErrorMessage(error, 'Dashboard unavailable'), code }));
      }
    };
    setState({ board: null, error: '', code: '' });
    load();
    const timer = window.setInterval(load, 20000);
    document.addEventListener('visibilitychange', load);
    return () => { alive.current = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [key]);
  return state;
}
