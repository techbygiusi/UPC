import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, ChevronDownIcon } from './Icons';

function optionText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(optionText).join('');
  if (React.isValidElement(node)) return optionText(node.props.children);
  return '';
}

function collectOptions(children, result = []) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      collectOptions(child.props.children, result);
      return;
    }
    if (child.type !== 'option') return;
    const label = child.props.children;
    const text = optionText(label);
    const rawValue = child.props.value !== undefined ? child.props.value : text;
    result.push({
      value: String(rawValue ?? ''),
      label,
      text,
      disabled: !!child.props.disabled,
      hidden: !!child.props.hidden,
      key: child.key ?? `${String(rawValue ?? '')}-${result.length}`
    });
  });
  return result;
}

export default function PortalSelect({
  children,
  value,
  onChange,
  disabled = false,
  required = false,
  className = '',
  id,
  name,
  title,
  'aria-label': ariaLabel,
  // 1.5.153: multiple = several values (value is an array); the list stays open while ticking entries.
  multiple = false,
  placeholder = '—',
  ...rest
}) {
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const buttonRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [menuStyle, setMenuStyle] = useState({});

  const options = useMemo(() => collectOptions(children, []), [children]);
  const visibleOptions = useMemo(() => options.filter((option) => !option.hidden), [options]);
  const currentValue = value === null || value === undefined ? '' : String(value);
  const currentValues = multiple ? (Array.isArray(value) ? value.map(String) : []) : null;
  const isSelected = (option) => (multiple ? currentValues.includes(option.value) : option.value === currentValue);
  const selected = multiple ? null : (options.find((option) => option.value === currentValue) || null);
  const selectedText = multiple ? options.filter((option) => currentValues.includes(option.value)).map((option) => option.text).join(', ') : '';

  const selectableIndexes = useMemo(
    () => visibleOptions.map((option, index) => (!option.disabled ? index : -1)).filter((index) => index >= 0),
    [visibleOptions]
  );

  const measureMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const gap = 6;
    const below = window.innerHeight - rect.bottom - gap - 10;
    const above = rect.top - gap - 10;
    const maxHeight = Math.max(150, Math.min(320, Math.max(below, above)));
    const useAbove = below < 210 && above > below;
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - rect.width - 10));
    setMenuStyle(useAbove
      ? { left, width: rect.width, maxHeight, bottom: Math.max(10, window.innerHeight - rect.top + gap) }
      : { left, width: rect.width, maxHeight, top: rect.bottom + gap });
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    measureMenu();
    const selectedIndex = visibleOptions.findIndex((option) => isSelected(option) && !option.disabled);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : (selectableIndexes[0] ?? -1));
    return undefined;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutside = (event) => {
      if (rootRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const closeOnViewportChange = () => setOpen(false);
    // 1.4.14: scrolling inside the list must not close it. Scrolling the page
    // or a dialog moves the list along with the field; it only closes when
    // the field leaves the screen.
    const onScroll = (event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return;
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return; }
      measureMenu();
    };
    document.addEventListener('pointerdown', closeOnOutside);
    window.addEventListener('resize', closeOnViewportChange);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      window.removeEventListener('resize', closeOnViewportChange);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const active = menuRef.current?.querySelector(`[data-portal-select-index="${activeIndex}"]`);
    active?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, open]);

  const emitChange = (option) => {
    if (!option || option.disabled) return;
    if (multiple) {
      const next = currentValues.includes(option.value) ? currentValues.filter((item) => item !== option.value) : [...currentValues, option.value];
      const target = { value: next, name, id };
      onChange?.({ target, currentTarget: target, type: 'change' });
      return;
    }
    const target = { value: option.value, name, id };
    onChange?.({ target, currentTarget: target, type: 'change' });
    setOpen(false);
    buttonRef.current?.focus();
  };

  const move = (direction) => {
    if (!selectableIndexes.length) return;
    const position = selectableIndexes.indexOf(activeIndex);
    const nextPosition = position < 0
      ? (direction > 0 ? 0 : selectableIndexes.length - 1)
      : (position + direction + selectableIndexes.length) % selectableIndexes.length;
    setActiveIndex(selectableIndexes[nextPosition]);
  };

  const onKeyDown = (event) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        move(event.key === 'ArrowDown' ? 1 : -1);
      }
      return;
    }
    if (event.key === 'Home' && open) {
      event.preventDefault();
      if (selectableIndexes.length) setActiveIndex(selectableIndexes[0]);
      return;
    }
    if (event.key === 'End' && open) {
      event.preventDefault();
      if (selectableIndexes.length) setActiveIndex(selectableIndexes[selectableIndexes.length - 1]);
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      emitChange(visibleOptions[activeIndex]);
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && !open) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  const menu = open && typeof document !== 'undefined' ? createPortal(
    <div
      ref={menuRef}
      className="portal-select-menu"
      role="listbox"
      aria-multiselectable={multiple || undefined}
      aria-label={ariaLabel || title || undefined}
      style={menuStyle}
    >
      {visibleOptions.map((option, index) => (
        <button
          type="button"
          key={option.key}
          role="option"
          aria-selected={isSelected(option)}
          disabled={option.disabled}
          data-portal-select-index={index}
          className={`portal-select-option${isSelected(option) ? ' selected' : ''}${activeIndex === index ? ' active' : ''}${multiple ? ' is-multi' : ''}`}
          onMouseEnter={() => { if (!option.disabled) setActiveIndex(index); }}
          onClick={() => emitChange(option)}
        >
          {multiple ? <span className={`portal-select-box${isSelected(option) ? ' on' : ''}`} aria-hidden="true"><CheckIcon size={12} /></span> : null}
          <span>{option.label}</span>
          {!multiple && isSelected(option) ? <span className="portal-select-check" aria-hidden="true">✓</span> : null}
        </button>
      ))}
      {!visibleOptions.length ? <div className="portal-select-empty">No options</div> : null}
    </div>,
    document.body
  ) : null;

  return (
    <div
      ref={rootRef}
      className={`portal-select${open ? ' open' : ''}${disabled ? ' disabled' : ''}`}
      data-required={required ? 'true' : undefined}
      {...Object.fromEntries(Object.entries(rest).filter(([key]) => key.startsWith('data-')))}
    >
      <button
        ref={buttonRef}
        id={id}
        name={name}
        type="button"
        className={`portal-select-trigger${className ? ` ${className}` : ''}`}
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-required={required || undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onKeyDown}
      >
        {multiple
          ? <span className={`portal-select-value${selectedText ? '' : ' placeholder'}`}>{selectedText || placeholder}</span>
          : <span className={`portal-select-value${selected ? '' : ' placeholder'}`}>{selected?.label ?? placeholder}</span>}
        <ChevronDownIcon size={16} className="portal-select-chevron" />
      </button>
      {name && !multiple ? <input type="hidden" name={name} value={currentValue} /> : null}
      {menu}
    </div>
  );
}
