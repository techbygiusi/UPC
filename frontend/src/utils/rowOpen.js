// 1.5.158: the whole row of a list opens the entry, not only its small button. Buttons, links, menus and
// fields inside the row keep their own click, and marking text does not open anything.
// The button in the row stays for the keyboard. Look: .is-row-link in selfhosted.css.
const OWN_CLICK = 'a, button, input, select, textarea, label, summary, [role="menu"], [role="menuitem"], [role="switch"]';

export const rowOpen = (open) => (event) => {
  if (event.defaultPrevented || event.target.closest?.(OWN_CLICK)) return;
  if (!event.currentTarget.contains(event.target)) return; // a popup rendered elsewhere
  if (String(window.getSelection?.() || '').trim()) return;
  open();
};
