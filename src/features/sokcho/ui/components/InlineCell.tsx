import React, { useEffect, useRef, useState } from 'react';
import { LIMITS } from '../utils';

interface InlineCellProps {
  value: string;
  fieldKey: keyof typeof LIMITS | string;
  tag?: 'span' | 'h3' | 'div';
  className?: string;
  placeholder?: string;
  multiline?: boolean;
  inlineBold?: boolean;
  autoFocusEdit?: boolean;
  editTrigger?: number;
  onCommit: (nextValue: string) => void;
  onCancelEmptyLocal?: () => void;
  onAdvanceNext?: () => void;
  onNotice: (msg: string) => void;
  lastDragEndRef?: React.MutableRefObject<number>;
}

const supportsPlaintextOnly = (() => {
  if (typeof document === 'undefined') return false;
  try {
    const d = document.createElement('div');
    d.contentEditable = 'plaintext-only';
    return d.contentEditable === 'plaintext-only';
  } catch {
    return false;
  }
})();

function renderInlineBold(text: string): React.ReactNode {
  if (!text) return null;
  const parts = text.split('**');
  if (parts.length === 1) return text;
  return parts.map((seg, i) => {
    if (!seg) return null;
    return i % 2 === 1 ? <b key={i}>{seg}</b> : <React.Fragment key={i}>{seg}</React.Fragment>;
  });
}

export const InlineCell: React.FC<InlineCellProps> = ({
  value,
  fieldKey,
  tag = 'span',
  className,
  placeholder,
  multiline = false,
  inlineBold = false,
  autoFocusEdit = false,
  editTrigger = 0,
  onCommit,
  onCancelEmptyLocal,
  onAdvanceNext,
  onNotice,
  lastDragEndRef,
}) => {
  const [editing, setEditing] = useState(autoFocusEdit);
  const elRef = useRef<HTMLElement | null>(null);
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const cancelledRef = useRef(false);
  const maxLen = (LIMITS as Record<string, number>)[fieldKey] ?? 500;

  useEffect(() => {
    if (editTrigger > 0) {
      setEditing(true);
    }
  }, [editTrigger]);

  useEffect(() => {
    const el = elRef.current;
    if (!el || !editing) return;
    cancelledRef.current = false;
    el.textContent = value;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }, [editing]); // intentionally only when entering edit mode

  const readText = (): string => {
    const el = elRef.current;
    if (!el) return value;
    let v = (el.innerText || '').replace(/\r/g, '');
    v = multiline ? v.trim() : v.replace(/\s*\n\s*/g, ' ').trim();
    if (v.length > maxLen) {
      v = v.slice(0, maxLen);
      onNotice(`최대 ${maxLen}자. 초과분 삭제`);
    }
    return v;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    downRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleClick = (e: React.MouseEvent) => {
    if (editing) return;
    const target = e.target as Element;
    if (target.closest('a[href]')) return;
    if (lastDragEndRef && performance.now() - lastDragEndRef.current < 500) return;
    if (downRef.current && Math.hypot(e.clientX - downRef.current.x, e.clientY - downRef.current.y) > 8) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel)) return;
    setEditing(true);
  };

  const handleBlur = () => {
    if (!editing) return;
    setEditing(false);
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    const next = readText();
    onCommit(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!editing) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelledRef.current = true;
      if (elRef.current) elRef.current.textContent = value;
      setEditing(false);
      if (!value && onCancelEmptyLocal) onCancelEmptyLocal();
      elRef.current?.blur();
    } else if (e.key === 'Enter') {
      if (e.shiftKey && multiline) {
        e.preventDefault();
        document.execCommand('insertLineBreak');
        return;
      }
      e.preventDefault();
      const next = readText();
      cancelledRef.current = true;
      setEditing(false);
      onCommit(next);
      if (onAdvanceNext) {
        onAdvanceNext();
      } else {
        elRef.current?.blur();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (!editing || supportsPlaintextOnly) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, text);
  };

  const Tag = tag as any;
  const contentEditableProp = editing
    ? supportsPlaintextOnly
      ? 'plaintext-only'
      : 'true'
    : undefined;

  return (
    <Tag
      ref={elRef}
      data-f={fieldKey}
      data-ph={placeholder || undefined}
      className={className}
      contentEditable={contentEditableProp}
      suppressContentEditableWarning
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
    >
      {editing ? undefined : inlineBold ? renderInlineBold(value) : value}
    </Tag>
  );
};
