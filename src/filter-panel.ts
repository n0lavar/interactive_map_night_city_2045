import type { Localization } from './locale.js';
import { readPreference, saveControlPreference, writePreference } from './preferences.js';
import { resolveTagIcons } from './tag-icons.js';

type SearchLocation = { reference: string; select: () => void };

const disabledSourcesKey = 'night-city-disabled-sources';
const selectedTagsKey = 'night-city-selected-tags';

function restoreSelection(key: string, ids: string[]) {
  try {
    const saved: unknown = JSON.parse(readPreference(key) ?? '[]');
    if (Array.isArray(saved)) return new Set(saved.filter((id): id is string => ids.includes(id)));
  } catch {
    // Use the default selection if the stored list cannot be read.
  }
  return new Set<string>();
}

function appendHighlight(element: HTMLElement, text: string, start: number, length: number) {
  const mark = document.createElement('mark');
  mark.textContent = text.slice(start, start + length);
  element.append(text.slice(0, start), mark, text.slice(start + length));
}

export function createFilterPanel(
  sources: string[],
  tags: string[],
  iconUrls: ReadonlyMap<string, string>,
  onFilterChange: () => void,
) {
  const panel = document.querySelector<HTMLDetailsElement>('#location-filters')!;
  const activeFilterCount = document.querySelector<HTMLSpanElement>('#active-filter-count')!;
  const search = document.querySelector<HTMLInputElement>('#location-search')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset-filters')!;
  const tagSearch = document.querySelector<HTMLInputElement>('#tag-search')!;
  const tagHeading = document.querySelector<HTMLElement>('#tag-filter-heading')!;
  const matchAny = document.querySelector<HTMLInputElement>('#tag-match-any')!;
  const tagOptions = document.querySelector<HTMLDivElement>('#tag-options')!;
  const sourceOptions = document.querySelector<HTMLDivElement>('#source-options')!;
  const chips = document.querySelector<HTMLDivElement>('#selected-tags')!;
  const results = document.querySelector<HTMLDivElement>('#search-results')!;
  const resultList = document.querySelector<HTMLUListElement>('#search-list')!;
  const status = document.querySelector<HTMLParagraphElement>('#search-status')!;
  const disabledSources = restoreSelection(disabledSourcesKey, sources);
  const enabledSources = new Set(sources.filter((id) => !disabledSources.has(id)));
  const selectedTags = restoreSelection(selectedTagsKey, tags);
  let localization: Localization;
  let locations: SearchLocation[] = [];
  let tagChoices: Array<{ id: string; label: HTMLLabelElement; input: HTMLInputElement }> = [];

  function saveSelection(key: string, ids: Iterable<string>) {
    writePreference(key, JSON.stringify([...ids]));
  }

  function searchable(text: string) {
    return text.trim().normalize().toLocaleLowerCase(document.documentElement.lang);
  }

  function tagIcon(id: string) {
    const [url] = resolveTagIcons([id], iconUrls);
    if (url) {
      const image = document.createElement('img');
      image.src = url;
      image.alt = '';
      return image;
    }
    const dot = document.createElement('span');
    dot.className = 'filter-tag-dot';
    dot.setAttribute('aria-hidden', 'true');
    return dot;
  }

  function renderChips() {
    chips.hidden = selectedTags.size === 0;
    chips.replaceChildren(...Array.from(selectedTags, (id) => {
      const name = localization.tagLabel(id);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('aria-label', localization.messages.removeTag.replace('{tag}', () => name));
      const remove = document.createElement('span');
      remove.textContent = '×';
      remove.setAttribute('aria-hidden', 'true');
      chip.append(tagIcon(id), name, remove);
      chip.addEventListener('click', () => {
        const index = Array.from(chips.children).indexOf(chip);
        tagChoices.find((choice) => choice.id === id)!.input.checked = false;
        selectedTags.delete(id);
        saveSelection(selectedTagsKey, selectedTags);
        renderChips();
        (chips.querySelectorAll('button')[Math.min(index, chips.children.length - 1)]
          ?? tagHeading).focus();
        onFilterChange();
      });
      return chip;
    }));
  }

  function checkbox(id: string, name: string, selected: Set<string>, isTag = false) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = selected.has(id);
    input.addEventListener('change', () => {
      if (input.checked) selected.add(id);
      else selected.delete(id);
      if (isTag) {
        saveSelection(selectedTagsKey, selectedTags);
        renderChips();
      } else {
        saveSelection(disabledSourcesKey, sources.filter((source) => !enabledSources.has(source)));
      }
      onFilterChange();
    });
    label.append(input);
    if (isTag) label.append(tagIcon(id));
    label.append(name);
    return { id, label, input };
  }

  function refineTagChoices() {
    const query = searchable(tagSearch.value);
    for (const { id, label } of tagChoices) {
      label.hidden = !searchable(localization.tagLabel(id)).includes(query) && !id.includes(query);
    }
  }

  function renderSearch() {
    const query = searchable(search.value);
    results.hidden = !query;
    const matches: Array<{ item: HTMLLIElement; rank: number }> = [];
    const byReference = query.includes(':');
    if (query) {
      const pattern = new RegExp(search.value.trim().normalize().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'iu');
      for (const { reference, select } of locations) {
        const text = localization.locationText(reference);
        const name = text.name.normalize();
        const description = text.description.normalize();
        const id = searchable(byReference ? reference : text.code);
        const idMatches = id.startsWith(query);
        const nameMatch = pattern.exec(name);
        const descriptionMatch = !idMatches && !nameMatch ? pattern.exec(description) : null;
        if (!idMatches && !nameMatch && !descriptionMatch) continue;

        let rank = 4;
        if (id === query) rank = 0;
        else if (nameMatch?.[0] === name) rank = 1;
        else if (nameMatch) rank = 2;
        else if (idMatches) rank = 3;

        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const title = document.createElement('span');
        if (nameMatch) appendHighlight(title, name, nameMatch.index, nameMatch[0].length);
        else title.textContent = name;
        const source = document.createElement('small');
        source.textContent = text.publication + ' · ' + text.code;
        button.append(title, source);
        if (descriptionMatch) {
          const start = Math.max(0, descriptionMatch.index - 42);
          const end = Math.min(description.length, descriptionMatch.index + descriptionMatch[0].length + 64);
          const snippet = document.createElement('small');
          snippet.className = 'search-snippet';
          if (start > 0) snippet.append('…');
          appendHighlight(snippet, description.slice(start, end), descriptionMatch.index - start, descriptionMatch[0].length);
          if (end < description.length) snippet.append('…');
          button.append(snippet);
        }
        button.addEventListener('click', select);
        item.append(button);
        matches.push({ item, rank });
      }
    }
    matches.sort((a, b) => a.rank - b.rank);
    resultList.replaceChildren(...matches.map(({ item }) => item));
    status.textContent = matches.length ? localization.locationCount(matches.length) : localization.messages.searchEmpty;
  }

  search.addEventListener('input', renderSearch);
  tagSearch.addEventListener('input', refineTagChoices);
  document.querySelector('#tag-match')!.addEventListener('change', onFilterChange);
  reset.addEventListener('click', () => {
    search.value = '';
    tagSearch.value = '';
    selectedTags.clear();
    matchAny.checked = true;
    for (const { input } of tagChoices) input.checked = false;
    for (const id of sources) enabledSources.add(id);
    for (const input of sourceOptions.querySelectorAll('input')) input.checked = true;
    for (const control of [search, tagSearch, matchAny]) saveControlPreference(control);
    saveSelection(selectedTagsKey, selectedTags);
    saveSelection(disabledSourcesKey, []);
    refineTagChoices();
    renderChips();
    onFilterChange();
  });

  return {
    enabledSources,
    selectedTags,
    get matchAnyTag() { return matchAny.checked; },
    selectOnlyTagBranch(id: string) {
      selectedTags.clear();
      for (const choice of tagChoices) {
        choice.input.checked = choice.id === id || choice.id.startsWith(`${id}.`);
        if (choice.input.checked) selectedTags.add(choice.id);
      }
      matchAny.checked = true;
      saveControlPreference(matchAny);
      saveSelection(selectedTagsKey, selectedTags);
      renderChips();
      onFilterChange();
    },
    setLanguage(next: Localization) {
      localization = next;
      const { messages, publicationTitle, tagLabel } = next;
      document.querySelector('#filter-heading')!.textContent = messages.filters;
      document.querySelector('#location-search-label')!.textContent = messages.searchLocations;
      document.querySelector('#source-filter-heading')!.textContent = messages.filterSources;
      reset.textContent = messages.resetFilters;
      search.placeholder = messages.searchLocationsHint;
      tagHeading.textContent = messages.filterTags;
      document.querySelector('#tag-match-label')!.textContent = messages.tagMatch;
      document.querySelector('#tag-match-all-label')!.textContent = messages.tagMatchAll;
      document.querySelector('#tag-match-any-label')!.textContent = messages.tagMatchAny;
      tagSearch.placeholder = messages.searchTags;
      tagSearch.setAttribute('aria-label', messages.searchTags);
      const collator = new Intl.Collator(document.documentElement.lang);
      tagChoices = [...tags].sort((a, b) => collator.compare(tagLabel(a), tagLabel(b)))
        .map((id) => checkbox(id, tagLabel(id), selectedTags, true));
      tagOptions.replaceChildren(...tagChoices.map(({ label }) => label));
      sourceOptions.replaceChildren(...sources.map((id) => checkbox(id, publicationTitle(id), enabledSources).label));
      refineTagChoices();
      renderChips();
      panel.hidden = false;
    },
    setLocations(visibleLocations: SearchLocation[]) {
      locations = visibleLocations;
      const count = selectedTags.size + sources.length - enabledSources.size;
      activeFilterCount.textContent = count ? localization.activeFilterCount(count) : '';
      activeFilterCount.hidden = count === 0;
      renderSearch();
    },
  };
}
