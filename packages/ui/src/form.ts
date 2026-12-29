import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  type FocusEvent,
  type FormEvent,
  type RefCallback,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

type Leaf = string | number | bigint | boolean | symbol | Date | Blob;
type At<Name extends string, Value, Deep extends 0[]> =
  | (unknown extends Value ? Name : Value extends Leaf | readonly Leaf[] ? Name : never)
  | (unknown extends Value ? never : `${Name}.${FieldName<Value, [...Deep, 0]>}`);

/**
 * The fields of a value by their way to it: `title`, or `guests.0.name`. It stops at five
 * deep, because a value can hold itself.
 */
export type FieldName<Value, Deep extends 0[] = []> = unknown extends Value
  ? string
  : Deep['length'] extends 5
    ? never
    : Value extends Leaf
      ? never
      : Value extends readonly (infer Item)[]
        ? At<`${number}`, NonNullable<Item>, Deep>
        : {
            [Key in keyof Value & string]-?: At<
              Key,
              unknown extends Value[Key] ? unknown : NonNullable<Value[Key]>,
              Deep
            >;
          }[keyof Value & string];

/** As Standard Schema has it. `in` comes from the server, and says which part of a request. */
type Issue = {
  in?: string;
  path?: readonly unknown[] | undefined;
  message: string;
};
type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const isInput = (part: unknown): part is Input =>
  part instanceof HTMLInputElement ||
  part instanceof HTMLSelectElement ||
  part instanceof HTMLTextAreaElement;

/** Every field that counts, in the order of the page. */
const fieldsOf = (form: HTMLFormElement): Input[] =>
  [...form.elements].filter(isInput).filter((field) => field.name && !field.matches(':disabled'));

function readField(field: Input): unknown {
  if (field instanceof HTMLSelectElement && field.multiple) {
    return [...field.selectedOptions].map((option) => option.value);
  }
  const { type, value } = field;
  if (field instanceof HTMLInputElement) {
    if (type === 'checkbox') return field.checked;
    if (type === 'file') return field.multiple ? [...(field.files ?? [])] : field.files?.[0];
    if (value && (type === 'number' || type === 'range')) return field.valueAsNumber;
  }
  // An empty date or address is no answer. An empty text is one.
  return value || (/^(text|textarea|search|password)$/.test(type) ? '' : undefined);
}

/** What stands in a form, in the shape of its schema. */
function readForm(form: HTMLFormElement): unknown {
  const all: Record<string, unknown> = {};
  for (const field of fieldsOf(form)) {
    if (field.type === 'radio' && !(field as HTMLInputElement).checked) continue;
    const parts = field.name.split('.');
    const last = parts.pop() ?? '';
    let at = all;
    parts.forEach((part, i) => {
      at[part] ??= /^\d+$/.test(parts[i + 1] ?? last) ? [] : {};
      at = at[part] as Record<string, unknown>;
    });
    at[last] = readField(field);
  }
  return all;
}

/** Fields with letters in a number, or half a date. The browser gives those as empty. */
const unreadableIn = (form: HTMLFormElement) =>
  fieldsOf(form)
    .filter((field) => field.validity.badInput)
    .map((field) => field.name);

/** To see whether something changed. A file has nothing that JSON would write. */
const written = (form: HTMLFormElement): string =>
  JSON.stringify([readForm(form), unreadableIn(form)], (_, value) =>
    value instanceof File ? [value.name, value.size, value.lastModified] : value,
  );

/** The name of the field that an issue is about, or of the one that holds it. */
function placeOf({ in: part = 'body', path = [] }: Issue, form: HTMLFormElement) {
  if (part !== 'body') return;
  const names = path.map((key) => String(Object(key).key ?? key));
  // Nobody sees a message beside a hidden field.
  const fields = fieldsOf(form).filter((field) => field.type !== 'hidden');
  for (; names.length > 0; names.pop()) {
    const name = names.join('.');
    if (fields.some((field) => field.name === name)) return name;
  }
}

/** One form on the page. In a dialog that opens again it is another one. */
type Shown = {
  form: HTMLFormElement;
  /** What stood in it at the start, or when it was last sent. */
  saved: string;
  isBusy: boolean;
  /** Fields that someone changed, and those that may show an error. */
  typed: Set<string>;
  checked: Set<string>;
  /** Whether what belongs to no field may show. */
  isTried: boolean;
  /** What the server said. The schema does not know it. */
  refused: readonly Issue[];
  /** How often it was checked. A check that has to wait can end after a later one. */
  turn: number;
  /** Asks before the tab closes. */
  ask: (event: BeforeUnloadEvent) => void;
};

type Drawn = { errors: ReadonlyMap<string, string>; refusal?: string; toFirst?: boolean };
const NOTHING: Drawn = { errors: new Map() };

export type FormOptions<Schema extends StandardSchemaV1, Answer> = {
  texts: {
    /** Beside a field with letters in a number, or half a date. */
    unreadable: string;
    /** Above the form when no answer came, or one that nobody meant. */
    notSent: string;
  };
  /** Gets what the schema made of the form. The `mutateAsync` of a change, most often. */
  send: (value: StandardSchemaV1.InferOutput<Schema>) => Promise<Answer>;
  /** After it was sent, when the form is still there. The form is busy until this is done. */
  done?: (answer: Answer) => unknown;
};

export type Form<Name extends string> = {
  /** For the `<form>`. */
  props: {
    ref: RefCallback<HTMLFormElement>;
    noValidate: true;
    onInput: (event: FormEvent<HTMLFormElement>) => void;
    onBlur: (event: FocusEvent<HTMLFormElement>) => void;
    onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  };
  /** For a field, with its place in the schema as its name. */
  field: (name: Name) => { name: Name; error: string | undefined };
  /** What is wrong and belongs to no field. */
  refusal: string | undefined;
  isSending: boolean;
  /** Whether something in it is not sent yet. */
  isDirty: () => boolean;
};

/**
 * Checks a form with the schema of its contract, and puts what is wrong beside its field,
 * also when the server says it. The browser keeps what is typed.
 */
export function useForm<Schema extends StandardSchemaV1, Answer>(
  schema: Schema,
  { texts, send, done }: FormOptions<Schema, Answer>,
): Form<FieldName<StandardSchemaV1.InferInput<Schema>>> {
  const now = useRef<Shown>(undefined);
  const [drawn, setDrawn] = useState(NOTHING);
  const [isSending, setSending] = useState(false);

  const isDirty = useCallback(
    () => now.current !== undefined && written(now.current.form) !== now.current.saved,
    [],
  );

  const ref = useCallback(
    (form: HTMLFormElement | null) => {
      if (!form) return;
      const ask = (event: BeforeUnloadEvent) => {
        if (isDirty()) event.preventDefault();
      };
      now.current = {
        form,
        saved: written(form),
        isBusy: false,
        typed: new Set(),
        checked: new Set(),
        isTried: false,
        refused: [],
        turn: 0,
        ask,
      };
      setDrawn(NOTHING);
      setSending(false);
      return () => {
        removeEventListener('beforeunload', ask);
        now.current = undefined;
      };
    },
    [isDirty],
  );

  // Only now the errors are on the page, so a screen reader reads the field with its own.
  useLayoutEffect(() => {
    if (!drawn.toFirst || !now.current) return;
    const { form } = now.current;
    const first = fieldsOf(form).find((field) => drawn.errors.has(field.name));
    // In a closed row it cannot get the focus.
    for (let row: Element | null | undefined = first; row; row = row.parentElement) {
      if (row instanceof HTMLDetailsElement) row.open = true;
    }
    first?.focus();
    // On an iPhone a button takes no focus, so the field can have it already. The browser
    // then leaves the page where it is. With its name and its error, in a part of ours.
    const place = first
      ? (first.closest('.ui-field') ?? first)
      : form.querySelector('[role=alert]');
    place?.scrollIntoView({ block: 'nearest' });
  }, [drawn]);

  function show(shown: Shown, issues: readonly Issue[], toFirst = false): void {
    if (now.current !== shown) return;
    const errors = new Map<string, string>();
    const others: string[] = [];
    for (const issue of [...issues, ...shown.refused]) {
      const name = placeOf(issue, shown.form);
      if (name === undefined) others.push(issue.message);
      else if (shown.checked.has(name) && !errors.has(name)) errors.set(name, issue.message);
    }
    const next: Drawn = { errors, toFirst };
    if (shown.isTried && others.length > 0) next.refusal = others.join('\n');
    const text = ({ errors, refusal }: Drawn) => JSON.stringify([...errors, refusal]);
    // The same again draws nothing.
    setDrawn((last) => (!toFirst && text(last) === text(next) ? last : next));
  }

  async function check({ form }: Shown) {
    const unreadable = unreadableIn(form).map((name) => ({
      path: name.split('.'),
      message: texts.unreadable,
    }));
    const result = await schema['~standard'].validate(readForm(form));
    if (unreadable.length === 0) return result;
    return { issues: [...unreadable, ...(result.issues ?? [])] };
  }
  async function checkAgain(shown: Shown): Promise<void> {
    shown.turn += 1;
    const { turn } = shown;
    const { issues = [] } = await check(shown);
    if (turn === shown.turn) show(shown, issues);
  }

  return {
    props: {
      ref,
      noValidate: true,
      onInput({ target }) {
        const shown = now.current;
        if (!shown || !isInput(target)) return;
        addEventListener('beforeunload', shown.ask);
        shown.typed.add(target.name);
        shown.refused = shown.refused.filter((issue) => placeOf(issue, shown.form) !== target.name);
        if (shown.checked.has(target.name)) void checkAgain(shown);
      },
      async onBlur({ target }: { target: EventTarget }) {
        const shown = now.current;
        if (!shown || !isInput(target)) return;
        // Who only tabs past an empty field hears nothing yet. Half a date changes nothing
        // for the browser, so it tells nobody.
        if (!shown.typed.has(target.name) && !target.validity.badInput) return;
        shown.checked.add(target.name);
        // An error above it would move the button from under the pointer, and its click
        // would then be lost.
        if (document.querySelector(':is(button, a, summary, label):active')) {
          await new Promise((resolve) => {
            addEventListener('mouseup', () => setTimeout(resolve), { once: true });
          });
        }
        await checkAgain(shown);
      },
      async onSubmit(event) {
        event.preventDefault();
        const shown = now.current;
        // Not the state: two clicks can come before React draws again.
        if (!shown || shown.isBusy) return;
        shown.isBusy = true;
        try {
          shown.refused = [];
          shown.isTried = true;
          for (const { name } of fieldsOf(shown.form)) shown.checked.add(name);
          // Not what stands there later: someone can type on while it is sent.
          let saved: string;
          let answer: Answer;
          try {
            let turn: number;
            let result: StandardSchemaV1.Result<unknown>;
            // Once more when someone typed while a check had to wait.
            do {
              turn = shown.turn += 1;
              saved = written(shown.form);
              result = await check(shown);
            } while (turn !== shown.turn);
            show(shown, result.issues ?? [], result.issues !== undefined);
            if (result.issues) return;
            setSending(true);
            answer = await send(result.value as StandardSchemaV1.InferOutput<Schema>);
          } catch (error) {
            // By their names, because the errors of `ask()` are in another package.
            const { name, message, issues = [] } = Object(error);
            if (name === 'Refused') shown.refused = issues.length > 0 ? issues : [{ message }];
            else shown.refused = [{ message: texts.notSent }];
            // For `window`, where the project hears of what nobody meant. The page itself
            // stopped what was aborted.
            if (!['Refused', 'Unreachable', 'AbortError'].includes(name)) reportError(error);
            show(shown, [], true);
            return;
          }
          if (now.current !== shown) return;
          shown.saved = saved;
          shown.isTried = false;
          if (!isDirty()) {
            shown.typed.clear();
            shown.checked.clear();
            // With it, some browsers load the page again when someone comes back to it.
            removeEventListener('beforeunload', shown.ask);
          }
          await done?.(answer);
        } finally {
          shown.isBusy = false;
          if (now.current === shown) setSending(false);
        }
      },
    },
    field: (name) => ({ name, error: drawn.errors.get(name) }),
    refusal: drawn.refusal,
    isSending,
    isDirty,
  };
}
