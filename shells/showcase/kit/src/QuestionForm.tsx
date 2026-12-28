// A question's form in plain elements, for a shell's stylesheet to dress:
// `[data-question]`, and `[data-answer]` buttons, `yes` or `other`.

import { useUnread } from "@domicile-desktop/manganese-page-requests/useUnread";
import { useEffect, useId, useRef, useState } from "react";

import type { Field, Question, Values } from "./question";
import { FieldKind, initialValues } from "./question";

type Props = {
  /** Whether the user is in the window that asks. */
  active: boolean;
  question: Question;
};

/**
 * Gives a yes its fields' values. Takes the keyboard while its window has it,
 * and for a question that grants something holds it on no button, so a key
 * meant for the page never answers. Such a yes also waits until the question
 * could be read.
 */
export const QuestionForm = ({ active, question }: Props) => {
  const {
    details,
    dismiss,
    fields,
    grants = false,
    message,
    others,
    title,
    yes,
  } = question;
  const heading = useId();
  const form = useRef<HTMLFormElement>(null);
  const [typed, setTyped] = useState<Values>({});
  const unread = useUnread([title, message, ...details].join("\n"));
  const values = { ...initialValues(fields), ...typed };

  useEffect(() => {
    if (active && form.current !== null && isKeyboardAt(form.current)) {
      const first = grants
        ? form.current
        : (form.current.querySelector<HTMLElement>("input, select") ??
          form.current.querySelector<HTMLElement>('[data-answer="yes"]'));
      first?.focus();
    }
  }, [active, grants]);

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a dialog, which Escape puts away from any of its fields
    <form
      aria-labelledby={heading}
      data-question=""
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          dismiss(values);
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!grants || !unread()) {
          yes.run(values);
        }
      }}
      ref={form}
      role="dialog"
      tabIndex={-1}
    >
      <h2 id={heading}>{title}</h2>
      {message === "" ? undefined : <p>{message}</p>}
      {details.length === 0 ? undefined : (
        <ul>
          {details.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {fields.map((field) => (
        <FieldInput
          field={field}
          key={field.name}
          onValue={(value) => {
            setTyped((was) => ({ ...was, [field.name]: value }));
          }}
          value={values[field.name] ?? field.initial}
        />
      ))}
      <footer>
        {others.map(({ label, run }) => (
          <button
            data-answer="other"
            key={label}
            onClick={() => {
              run(values);
            }}
            type="button"
          >
            {label}
          </button>
        ))}
        <button data-answer="yes" type="submit">
          {yes.label}
        </button>
      </footer>
    </form>
  );
};

/** Whether focus is in `form`'s window or nowhere, not in a panel. */
const isKeyboardAt = (form: HTMLElement): boolean =>
  document.activeElement === document.body ||
  form.closest("[data-window]")?.contains(document.activeElement) === true;

type FieldProps = {
  field: Field;
  value: string;
  onValue: (value: string) => void;
};

const FieldInput = ({ field, onValue, value }: FieldProps) => {
  switch (field.kind) {
    case FieldKind.Text:
    case FieldKind.Secret: {
      return (
        <label>
          {field.label}
          <input
            autoComplete="off"
            onChange={(event) => {
              onValue(event.target.value);
            }}
            type={field.kind === FieldKind.Secret ? "password" : "text"}
            value={value}
          />
        </label>
      );
    }
    case FieldKind.Picker: {
      return (
        <label>
          {field.label}
          <input
            max={field.max}
            min={field.min}
            onChange={(event) => {
              onValue(event.target.value);
            }}
            step={field.step}
            type={field.type}
            value={value}
          />
        </label>
      );
    }
    case FieldKind.Toggle: {
      return (
        <label data-toggle="">
          <input
            checked={value === "yes"}
            onChange={(event) => {
              onValue(event.target.checked ? "yes" : "");
            }}
            type="checkbox"
          />
          {field.label}
        </label>
      );
    }
    case FieldKind.Choice: {
      return (
        <fieldset>
          <legend>{field.label}</legend>
          {field.options.map((option) => (
            <label data-toggle="" key={option.value}>
              <input
                checked={option.value === value}
                name={field.name}
                onChange={() => {
                  onValue(option.value);
                }}
                type="radio"
              />
              {option.label}
            </label>
          ))}
        </fieldset>
      );
    }
  }
};
