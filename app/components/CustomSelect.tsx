"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

type Option = { value: string; label: string };

type CustomSelectProps = {
  value?: string;
  onChange?: (value: string) => void;
  defaultValue?: string;
  name?: string;
  options: Option[];
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
};

/**
 * Native <select> popups can't be restyled cross-browser (Safari/Firefox
 * lock that panel to OS chrome). This is a themed drop-in replacement.
 * Pass value+onChange for controlled use, or defaultValue+name to behave
 * like a native field inside a form submitted via FormData.
 */
export default function CustomSelect({ value, onChange, defaultValue, name, options, disabled, placeholder, className, ariaLabel }: CustomSelectProps) {
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue ?? options[0]?.value ?? "");
  const currentValue = isControlled ? value : internalValue;

  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ top?: number; bottom?: number; left?: number; right?: number; minWidth: number; maxHeight: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = options.find((option) => option.value === currentValue);

  useEffect(() => {
    if (!open) return;

    function close() {
      setOpen(false);
    }

    function handleClickOutside(event: MouseEvent) {
      if (buttonRef.current?.contains(event.target as Node)) return;
      if (listRef.current?.contains(event.target as Node)) return;
      close();
    }

    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }

    // The keyboard starts from the chosen option, as in a native list.
    const list = listRef.current;
    // On the browser's top layer nothing on the page (a later field, a dialog) can cover the list.
    list?.showPopover?.();
    (list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    list?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });

    // Capture-phase scroll fires for scrolling inside the list itself too
    // (it's independently scrollable via max-height/overflow-y) - only
    // close for a scroll outside the list, i.e. the page/modal scrolling
    // underneath and leaving the fixed-positioned list visually detached.
    function handleScroll(event: Event) {
      if (listRef.current?.contains(event.target as Node)) return;
      close();
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggleOpen() {
    if (disabled) return;
    if (!open && buttonRef.current) {
      const box = buttonRef.current.getBoundingClientRect();
      // Flip the list above the trigger when there isn't enough room below
      // for even a short list (estimated against the list's own max-height)
      // - otherwise a trigger near the bottom of the screen (e.g. the
      // composer toolbar) opens a menu that's immediately clipped by the
      // viewport edge, appearing to not open at all.
      const estimatedListHeight = Math.min(320, options.length * 40 + 12);
      const spaceBelow = window.innerHeight - box.bottom;
      const opensUpward = spaceBelow < estimatedListHeight && box.top > spaceBelow;
      // The list may grow wider than a narrow trigger, towards the side with room.
      const screen = document.documentElement.clientWidth;
      const minWidth = Math.min(Math.max(box.width, 120), screen - 16);
      const fromRight = getComputedStyle(buttonRef.current).direction === "rtl" ? box.right - minWidth >= 8 : box.left + minWidth > screen - 8;
      setRect({
        ...(opensUpward ? { bottom: window.innerHeight - box.top + 6 } : { top: box.bottom + 6 }),
        ...(fromRight ? { right: screen - box.right } : { left: box.left }),
        minWidth,
        maxHeight: Math.max(120, Math.min(320, (opensUpward ? box.top : spaceBelow) - 14))
      });
    }
    setOpen((current) => !current);
  }

  function selectOption(next: string) {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  }

  function handleListKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      // Closes the list only, not the dialog around it.
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "ArrowDown" ? Math.min(at + 1, items.length - 1) : event.key === "ArrowUp" ? Math.max(at - 1, 0) : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div className={`custom-select${className ? ` ${className}` : ""}`}>
      {name ? <input type="hidden" name={name} value={currentValue} /> : null}
      <button
        type="button"
        ref={buttonRef}
        className={`custom-select-trigger${open ? " open" : ""}`}
        onClick={toggleOpen}
        onKeyDown={(event) => {
          if (open || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
          event.preventDefault();
          toggleOpen();
        }}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{selected?.label || placeholder || ""}</span>
      </button>
      {open && rect ? (
        <div ref={listRef} popover="manual" className="custom-select-list" role="listbox" onKeyDown={handleListKey} style={{ inset: "auto", margin: 0, ...rect, maxWidth: "calc(100vw - 16px)" }}>
          {options.map((option) => (
            <button
              type="button"
              key={option.value}
              role="option"
              aria-selected={option.value === currentValue}
              className={`custom-select-option${option.value === currentValue ? " selected" : ""}`}
              onClick={() => selectOption(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
