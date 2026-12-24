import { useEffect } from 'react';
import { editionBrand } from '../editions'; // 1.5.141: name of an edition in the tab title

// 1.4.55: browser tab title like "windowi · RDP · UPC · Ultimate Private Cloud",
// so open console and file tabs can be told apart. Restored on leave.
const baseTitle = () => editionBrand()?.title || 'UPC';

export default function usePageTitle(...parts) {
  const title = parts.filter(Boolean).join(' · ');
  useEffect(() => {
    document.title = title ? `${title} · ${baseTitle()}` : baseTitle();
  }, [title]);
  useEffect(() => () => { document.title = baseTitle(); }, []);
}
