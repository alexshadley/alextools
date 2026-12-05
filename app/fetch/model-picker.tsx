import { useEffect, useId, useRef, useState } from 'react';
import { button, mono } from './ui';

/** A model the chat can run on, with DeepInfra's USD prices per 1M tokens. */
export type Model = { id: string; name: string; inputPrice: number; outputPrice: number };

const price = (value: number) => `$${value}`;

/** Picks a model. Opens upward by default because the chat composer sits at the bottom of the page. */
export default function ModelPicker({ models, value, onChange, disabled, placement = 'up', title = "Model for this chat. It can't be changed after the first message." }: {
  models: Model[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  placement?: 'up' | 'down';
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = models.find((model) => model.id === value) ?? models[0];

  useEffect(() => {
    if (!open) return;
    listRef.current?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  const show = () => {
    setHighlight(Math.max(0, models.findIndex((model) => model.id === selected?.id)));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };
  const choose = (model: Model) => {
    onChange(model.id);
    close();
  };

  const onListKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlight((index) => (index + step + models.length) % models.length);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setHighlight(event.key === 'Home' ? 0 : models.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(models[highlight]);
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close();
    }
  };

  return (
    <div ref={rootRef} className="relative min-w-0" style={mono}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => open ? setOpen(false) : show()}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show();
          }
        }}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`Model: ${selected?.name}`}
        title={title}
        className={`${button('plain')} min-w-0 max-w-full`}
      >
        <span className="min-w-0 truncate">{selected?.name}</span>
        <span aria-hidden="true" className="text-[9px]">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label="Model"
          aria-activedescendant={`${listId}-${highlight}`}
          onKeyDown={onListKey}
          className={`absolute left-0 z-20 ${placement === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'} w-max min-w-full max-w-[calc(100vw-3rem)] border border-[#121212] bg-[#fff7f4] shadow-[2px_2px_0_#121212] outline-none`}
        >
          {models.map((model, index) => (
            <li
              key={model.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={model.id === selected?.id}
              onClick={() => choose(model)}
              onPointerMove={() => setHighlight(index)}
              className={`flex cursor-pointer items-baseline gap-6 border-b border-[#121212] px-3 py-2 last:border-b-0 ${index === highlight ? 'bg-[#f4d06f]' : ''}`}
            >
              <span className="flex items-baseline gap-2 font-medium">
                <span aria-hidden="true" className="w-2">{model.id === selected?.id ? '✓' : ''}</span>
                {model.name}
              </span>
              <span className="ml-auto font-light whitespace-nowrap" title="USD per million input / output tokens">
                {price(model.inputPrice)} in · {price(model.outputPrice)} out /Mtok
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
