import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { UNSAVED_QUESTION, UnsavedTracker, dialogStack, isEditableType, isOutsideClick, isTextualType, type DialogMode, type FieldLike } from "./dialogClose";

// Block BUG-ITEM. Every admin popup that edits something closes through this
// hook (the rules are in dialogClose.ts). Spread `backdropProps` on the
// backdrop, `dialogProps` on the panel, `closeButtonProps` on the X (and on a
// Cancel that should ask), and render `prompt` inside the panel. A save that
// closes the popup calls the component's own onClose, never `requestClose`.

const describe = (el: Element): FieldLike => {
  const f = el as HTMLInputElement;
  return { isConnected: el.isConnected, type: f.type, checked: f.checked, value: f.value ?? "", inForm: el.closest("form") !== null, isTextual: isTextualType(el.tagName, f.type) };
};
const fieldOf = (t: EventTarget | null): Element | null => (t instanceof Element && isEditableType(t.tagName, (t as HTMLInputElement).type) ? t : null);
// Keeps the focus where it is, so pressing the backdrop, the X or a button in
// the question never leaves (and so saves) the field being typed in.
const keepFocus = (e: MouseEvent) => e.preventDefault();

export function useDialogClose({ onClose, mode = "auto", disabled = false }: { onClose: () => void; mode?: DialogMode; disabled?: boolean }) {
  const [id] = useState(() => Symbol("dialog"));
  const [tracker] = useState(() => new UnsavedTracker<Element>(mode, describe));
  const [asking, setAsking] = useState(false);
  const latest = useRef({ onClose, disabled, asking });
  useEffect(() => {
    latest.current = { onClose, disabled, asking };
  });
  const press = useRef({ down: false, up: false });

  const requestClose = useCallback(() => {
    if (latest.current.disabled) return;
    if (tracker.isDirty()) setAsking(true);
    else latest.current.onClose();
  }, [tracker]);

  useEffect(() => {
    dialogStack.push(id);
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || !dialogStack.isTop(id)) return;
      e.preventDefault();
      if (latest.current.asking) setAsking(false);
      else requestClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      dialogStack.remove(id);
    };
  }, [id, requestClose]);

  const seen = (e: SyntheticEvent) => {
    const f = fieldOf(e.target);
    if (f) tracker.seen(f);
  };
  const edited = (e: SyntheticEvent) => {
    const f = fieldOf(e.target);
    if (f) tracker.edited(f);
  };

  const backdropProps = {
    onMouseDown: (e: MouseEvent) => {
      press.current = { down: e.target === e.currentTarget, up: false };
      if (press.current.down) e.preventDefault();
    },
    onMouseUp: (e: MouseEvent) => {
      press.current.up = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      const outside = isOutsideClick(press.current.down, press.current.up, e.target === e.currentTarget);
      press.current = { down: false, up: false };
      if (outside) requestClose();
    },
  };

  const dialogProps = {
    onFocusCapture: seen,
    onPointerDownCapture: seen,
    onInputCapture: edited,
    onChangeCapture: edited,
    onBlurCapture: (e: SyntheticEvent) => {
      const f = fieldOf(e.target);
      if (f) tracker.left(f);
    },
    onSubmitCapture: (e: SyntheticEvent) => {
      const form = e.target as HTMLFormElement;
      tracker.submitted([...form.elements].filter((el) => fieldOf(el) !== null));
    },
  };

  const closeButtonProps = { onMouseDown: keepFocus, onClick: requestClose };

  const prompt: ReactNode = asking ? (
    <div className="confirm-discard-backdrop" onMouseDown={keepFocus} data-confirm="discard">
      <div className="confirm-discard" role="alertdialog" aria-modal="true" aria-label="Unsaved changes">
        <p aria-live="assertive">{UNSAVED_QUESTION}</p>
        <div className="form-actions">
          <button type="button" className="btn-primary" onMouseDown={keepFocus} onClick={() => setAsking(false)}>
            Keep editing
          </button>
          <button
            type="button"
            className="btn-secondary"
            onMouseDown={keepFocus}
            onClick={() => {
              setAsking(false);
              latest.current.onClose();
            }}
          >
            Discard
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return { backdropProps, dialogProps, closeButtonProps, requestClose, prompt, markSaved: () => tracker.markSaved() };
}
