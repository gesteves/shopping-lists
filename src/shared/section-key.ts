// The key of the store section that the classifier gave an item: its name,
// and its notes if it has notes. The notes can tell the section ("Cheese",
// "from the deli counter"), thus the same name with other notes is a
// different key. A section that a person selected is for the name only.
// The server (name_sections) and the client use it.
import { nameKey } from "./names";

/** The name key, then the notes key on a new line if there are notes. */
export function sectionKey(name: string, notes: string | undefined): string {
  const notesKey = nameKey(notes ?? "");
  return notesKey ? `${nameKey(name)}\n${notesKey}` : nameKey(name);
}

/** The name key of a section key. */
export function nameKeyOf(key: string): string {
  const end = key.indexOf("\n");
  return end < 0 ? key : key.slice(0, end);
}
