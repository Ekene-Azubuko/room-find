import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Icon, type IconName } from "./Icon";

export type QuestionRow = {
  id: string;
  label: string;
  answer: string;
  icon?: IconName;
  group?: string;
};

/** Display saved answers beside a focused, cancellable single-question editor. */
export function QuestionList({
  rows,
  heading,
  grouped = false,
  open,
  children,
  onOpen,
  onClose,
  busy = false,
}: {
  rows: QuestionRow[];
  heading?: ReactNode;
  grouped?: boolean;
  open: string | null;
  children: ReactNode;
  onOpen: (id: string) => void;
  onClose: () => void;
  busy?: boolean;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const previous = useRef<string | null>(null);
  const editor = useRef<HTMLElement>(null);
  const [mobile, setMobile] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 700px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(max-width: 700px)");
    /** Keep the focused editor accessible when the viewport changes. */
    function resize() {
      setMobile(query.matches);
    }
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (!mobile || !open) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [mobile, open]);
  useLayoutEffect(() => {
    if (busy) return;
    if (open)
      editor.current
        ?.querySelector<HTMLElement>("input, select, textarea, button")
        ?.focus();
    else if (previous.current) buttons.current.get(previous.current)?.focus();
    previous.current = open;
  }, [open, busy]);
  return (
    <div className={`question-workspace ${open ? "editing" : ""}`}>
      <div className="question-list-column" inert={mobile && !!open}>
        {heading}
        {[
          ...(grouped
            ? new Set(rows.map((row) => row.group || "Questions"))
            : ["Questions"]),
        ].map((group) => (
          <section className="question-list" key={group} aria-label={group}>
            {grouped && <h2 className="question-group-heading">{group}</h2>}
            {rows
              .filter((row) => !grouped || row.group === group)
              .map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={`question-row ${open === row.id ? "active" : ""}`}
                  ref={(button) => {
                    if (button) buttons.current.set(row.id, button);
                    else buttons.current.delete(row.id);
                  }}
                  disabled={busy}
                  aria-expanded={open === row.id}
                  aria-controls={
                    open === row.id ? "question-editor" : undefined
                  }
                  onClick={() => onOpen(row.id)}
                >
                  <span className="question-row-icon">
                    <Icon name={row.icon || "home"} />
                  </span>
                  <span className="question-row-content">
                    <strong>{row.label}</strong>
                    <span
                      className={row.answer ? "saved-answer" : "unanswered"}
                    >
                      {row.answer || "Add"}
                    </span>
                  </span>
                  <Icon name="back" className="question-chevron" />
                </button>
              ))}
          </section>
        ))}
      </div>
      {open ? (
        <section
          id="question-editor"
          className="surface question-editor"
          ref={editor}
          role={mobile ? "dialog" : "region"}
          aria-modal={mobile ? true : undefined}
          aria-label={rows.find((row) => row.id === open)?.label}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.preventDefault();
              onClose();
            }
            if (mobile && event.key === "Tab") {
              const controls = Array.from(
                editor.current!.querySelectorAll<HTMLElement>(
                  'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]',
                ),
              );
              const tabbable = controls.filter(
                (control) =>
                  !(control instanceof HTMLInputElement) ||
                  control.type !== "radio" ||
                  control.checked ||
                  !controls.some(
                    (other) =>
                      other instanceof HTMLInputElement &&
                      other.type === "radio" &&
                      other.name === control.name &&
                      other.checked,
                  ),
              );
              const first = tabbable[0],
                last = tabbable[tabbable.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              }
              if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }
          }}
        >
          {children}
        </section>
      ) : (
        <div className="surface question-placeholder">
          <h2>Make yourself at home</h2>
          <p>Choose a question to view or edit your answer.</p>
        </div>
      )}
    </div>
  );
}
