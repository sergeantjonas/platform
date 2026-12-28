/** Stands in for the library `cn`, which a component of shadcn asks for. */
export const cn = (...names: (string | null | undefined)[]) => names.filter(Boolean).join(' ');
