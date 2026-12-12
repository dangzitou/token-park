import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface Option {
  value: string;
  label: string;
  group?: string;
  icon?: React.ReactNode;
}

interface Props {
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  variant?: 'field' | 'arena';
  editable?: boolean;
  placeholder?: string;
}

export function ParkSelect({ label, options, value, onChange, variant = 'field', editable, placeholder }: Props) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState('');
  const selected = options.find(o => o.value === value);
  const items = query ? options.filter(o =>
    [o.label, o.value, o.group].some(text => text?.toLowerCase().includes(query))
  ) : options;

  function show() {
    setQuery('');
    setActive(options.findIndex(o => o.value === value));
    setOpen(true);
  }

  function choose(option: Option) {
    setOpen(false);
    onChange(option.value);
  }

  // The form and navigation both clip overflowing content. Position the portal
  // against the visible viewport, including when a mobile keyboard is open.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = anchor.current!;
    const list = menu.current!;
    const viewport = window.visualViewport;
    function place() {
      const box = trigger.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const width = Math.min(Math.max(box.width, 168), window.innerWidth - 16);
      const above = box.top - top - 12;
      const below = bottom - box.bottom - 12;
      const flip = below < 260 && above > below;
      if (!box.width || box.bottom <= top || box.top >= bottom) return setOpen(false);
      Object.assign(list.style, {
        width: width + 'px',
        left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + 'px',
        top: (flip ? box.top - 4 : box.bottom + 4) + 'px',
        transform: flip ? 'translateY(-100%)' : '',
        maxHeight: Math.min(300, flip ? above : below) + 'px',
      });
    }
    function outside(e: Event) {
      if (!trigger.contains(e.target as Node) && !list.contains(e.target as Node)) setOpen(false);
    }
    function scroll(e: Event) {
      if (e.target !== list) place();
    }
    place();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !menu.current) return;
    const list = menu.current;
    const row = document.getElementById(id + active);
    if (!row) list.scrollTop = 0;
    else if (items[active]?.value === value) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    else if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }, [open, active, query, id]);

  function keyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    if (!editable && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const prefix = now - search.current.at < 700 ? search.current.text : '';
      const text = prefix + e.key.toLowerCase();
      search.current = { text, at: now };
      const match = options.findIndex(o => o.label.toLowerCase().startsWith(text));
      if (match >= 0) {
        setOpen(true);
        setActive(match);
      }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        show();
        if (!selected) setActive(e.key === 'ArrowDown' ? 0 : options.length - 1);
      } else setActive(e.key === 'ArrowDown' ? Math.min(items.length - 1, active + 1) : Math.max(0, active - 1));
    } else if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (open && e.key === 'Tab') setOpen(false);
    else if (open && (e.key === 'Enter' || (!editable && e.key === ' '))) {
      e.preventDefault();
      if (items[active]) choose(items[active]);
      else setOpen(false);
    } else if (open && !editable && (e.key === 'Home' || e.key === 'End')) {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : items.length - 1);
    }
  }

  const control = {
    role: 'combobox',
    'aria-label': label,
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    'aria-activedescendant': open && items[active] ? id + active : undefined,
    onKeyDown: keyDown,
  };
  return (
    <div ref={anchor} className={`park-select ${variant === 'field' ? 'px-select' : 'arena-picker px-tab'}`}>
      {editable ? <>
        <input {...control} className="px-input" value={value} required placeholder={placeholder}
          autoComplete="off" aria-autocomplete="list" onClick={show}
          onChange={e => {
            setQuery(e.target.value.trim().toLowerCase());
            setActive(-1);
            setOpen(true);
            onChange(e.target.value);
          }} />
        <button type="button" tabIndex={-1} className="picker-toggle" aria-label="显示模型列表"
          onClick={() => open ? setOpen(false) : show()} onKeyDown={keyDown} />
      </> : (
        <button {...control} type="button" className={variant === 'field' ? 'picker-button px-input' : 'picker-button'} onClick={() => open ? setOpen(false) : show()}>
          <span>{selected?.label ?? placeholder}</span>
        </button>
      )}
      {open && createPortal(
        <div ref={menu} id={id} role="listbox" aria-label={label} className="picker-menu"
          onMouseDown={e => e.preventDefault()} onClick={e => e.stopPropagation()}>
          {items.map((o, i) => (
            <React.Fragment key={o.value}>
              {o.group && o.group !== items[i - 1]?.group && <div className="picker-group" role="presentation">{o.group}</div>}
              <div id={id + i} role="option" aria-selected={o.value === value}
                className={i === active ? 'picker-current' : ''} onClick={() => choose(o)}>
                {o.icon}<span>{o.label}{editable && o.label !== o.value && <small>{o.value}</small>}</span>
              </div>
            </React.Fragment>
          ))}
          {!items.length && <div className="picker-group">使用输入的自定义模型 ID</div>}
        </div>, document.body
      )}
    </div>
  );
}
