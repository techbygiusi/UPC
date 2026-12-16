import { useEffect } from 'react';

// 1.4.55: browser tab title like "windowi · RDP · UPC · Ultimate Private Cloud",
// so open console and file tabs can be told apart. Restored on leave.
const BASE_TITLE = 'UPC';

export default function usePageTitle(...parts) {
  const title = parts.filter(Boolean).join(' · ');
  useEffect(() => {
    document.title = title ? `${title} · ${BASE_TITLE}` : BASE_TITLE;
  }, [title]);
  useEffect(() => () => { document.title = BASE_TITLE; }, []);
}
