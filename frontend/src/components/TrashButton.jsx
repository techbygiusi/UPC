import React from 'react';
import { TrashIcon } from './Icons';

// Einheitlicher Lösch-Knopf: quadratisch, nur der Mülleimer in der Fehlerfarbe des Themes (--danger-text),
// Rahmen wie ein Feld, beim Überfahren Rahmen und Fläche in --danger. Aussehen nur in selfhosted.css (.upc-trash-btn).
// label ist Pflicht (Tooltip und Screenreader); small für Zeilen mit kleinen Knöpfen (btn-small).
export default function TrashButton({ label, small = false, className = '', title, ...rest }) {
  const classes = ['upc-trash-btn', small ? 'is-small' : '', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={classes} title={title || label} aria-label={label} {...rest}>
      <TrashIcon size={small ? 16 : 18} />
    </button>
  );
}
