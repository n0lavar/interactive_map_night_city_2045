export function recordNotes(label: string, text: string) {
  const notes = document.createElement('p');
  const heading = document.createElement('strong');
  notes.className = 'location-notes';
  heading.textContent = label;
  notes.append(heading, document.createTextNode(` ${text}`));
  return notes;
}
