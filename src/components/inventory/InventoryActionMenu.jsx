import { useId, useRef } from 'react';
import { MoreHorizontal } from 'lucide-react';

export default function InventoryActionMenu({ label, actions }) {
  const id = useId();
  const trigger = useRef(null);
  const menu = useRef(null);
  function close(restore = true) {
    menu.current.hidePopover();
    if (restore) trigger.current.focus({ preventScroll: true });
  }
  function open(event) {
    event.preventDefault();
    const rect = trigger.current.getBoundingClientRect();
    const node = menu.current;
    node.style.left = Math.max(8, Math.min(window.innerWidth - 232, rect.right - 224)) + 'px';
    node.style.top = Math.max(8, Math.min(window.innerHeight - actions.length * 40 - 16, rect.bottom + 4)) + 'px';
    node.showPopover();
    node.querySelector('button')?.focus({ preventScroll: true });
  }
  return <>
    <button type="button" ref={trigger} aria-label={'More actions for ' + label} title="More actions"
      aria-haspopup="menu" aria-controls={id} onClick={open}
      onKeyDown={(event) => { if (event.key === 'ArrowDown') open(event); }}
      className="grid size-8 shrink-0 place-items-center rounded-lg text-mf-accent hover:bg-mf-soft">
      <MoreHorizontal size={17} aria-hidden="true" />
    </button>
    <div id={id} ref={menu} popover="auto" role="menu" aria-label={'Actions for ' + label}
      onKeyDown={(event) => {
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const index = buttons.indexOf(document.activeElement);
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
            (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus({ preventScroll: true });
        }
        if (event.key === 'Tab') close();
      }}
      className="fixed m-0 w-56 max-w-[calc(100vw-1rem)] rounded-xl border border-mf-border bg-mf-surface p-1 text-mf-text shadow-xl">
      {actions.map(({ label: name, run }) => <button key={name} type="button" role="menuitem"
        className="block min-h-10 w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-mf-soft"
        onClick={() => { close(); run(); }}>{name}</button>)}
    </div>
  </>;
}
