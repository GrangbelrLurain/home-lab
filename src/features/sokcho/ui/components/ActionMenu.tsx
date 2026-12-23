import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface MenuItemDef {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  confirm?: string;
  onSelect: () => void;
}

interface ActionMenuProps {
  anchor: HTMLElement | null;
  items: MenuItemDef[];
  onClose: (refocus: boolean) => void;
}

export const ActionMenu: React.FC<ActionMenuProps> = ({ anchor, items, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [confirmItem, setConfirmItem] = useState<MenuItemDef | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });

  useEffect(() => {
    setConfirmItem(null);
  }, [anchor, items]);

  useLayoutEffect(() => {
    if (!anchor || !menuRef.current) return;
    const r = anchor.getBoundingClientRect();
    const mw = menuRef.current.offsetWidth;
    const mh = menuRef.current.offsetHeight;
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) {
      top = Math.max(8, r.top - 4 - mh);
    }
    const left = Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8));
    setPos({ top, left });
  }, [anchor, items, confirmItem]);

  useEffect(() => {
    if (!anchor) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    first?.focus({ preventScroll: true });

    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || anchor.contains(t)) return;
      onClose(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose(true);
      }
    };
    const onScrollOrResize = () => onClose(false);

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [anchor, onClose]);

  if (!anchor) return null;

  return (
    <div
      ref={menuRef}
      className="lv-menu"
      role="menu"
      style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
    >
      {confirmItem ? (
        <>
          <p className="lv-confirm">{confirmItem.confirm}</p>
          <div className="lv-confirm-btns">
            <button type="button" className="lv-mi" onClick={() => onClose(true)}>
              취소
            </button>
            <button
              type="button"
              className="lv-mi danger"
              onClick={() => {
                onClose(false);
                confirmItem.onSelect();
              }}
            >
              삭제
            </button>
          </div>
        </>
      ) : (
        items.map((it) => (
          <button
            key={it.label}
            type="button"
            className={`lv-mi${it.danger ? ' danger' : ''}`}
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              if (it.confirm) {
                setConfirmItem(it);
              } else {
                onClose(false);
                it.onSelect();
              }
            }}
          >
            {it.label}
          </button>
        ))
      )}
    </div>
  );
};
