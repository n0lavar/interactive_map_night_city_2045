import type { Localization } from './locale.js';
import { track } from './analytics.js';
import { readJsonPreference, writeJsonPreference, readPreference, saveControlPreference, writePreference } from './preferences.js';
import { resolveTagIcons } from './tag-icons.js';

type SearchLocation = { reference: string; select: () => void };
type SearchStreet = { id: string; select: () => void };
type TagNode = {
  id: string;
  name: string;
  item: HTMLLIElement;
  input: HTMLInputElement;
  showSearchMatches?: (searching: boolean) => void;
  children: TagNode[];
  tagIds: string[];
};

const disabledSourcesKey = 'night-city-disabled-sources';
const selectedTagsKey = 'night-city-selected-tags';

function restoreSelection(key: string, ids: string[]) {
  const saved = readJsonPreference(key);
  return new Set(Array.isArray(saved) ? saved.filter((id): id is string => ids.includes(id)) : []);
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
  streets: SearchStreet[],
  onFilterChange: () => void,
) {
  const panel = document.querySelector<HTMLDetailsElement>('#location-filters')!;
  const activeFilterCount = document.querySelector<HTMLSpanElement>('#active-filter-count')!;
  const search = document.querySelector<HTMLInputElement>('#location-search')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset-filters')!;
  const disabledHint = panel.querySelector<HTMLElement>('#filters-disabled')!;
  const groups = panel.querySelectorAll<HTMLElement>('.filter-body > .map-menu-group');
  const tagSearch = document.querySelector<HTMLInputElement>('#tag-search')!;
  const tagHeading = document.querySelector<HTMLElement>('#tag-filter-heading')!;
  const matchAny = document.querySelector<HTMLInputElement>('#tag-match-any')!;
  const tagOptions = document.querySelector<HTMLUListElement>('#tag-options')!;
  const sourceOptions = document.querySelector<HTMLDivElement>('#source-options')!;
  const results = document.querySelector<HTMLDivElement>('#search-results')!;
  const resultList = document.querySelector<HTMLUListElement>('#search-list')!;
  const status = document.querySelector<HTMLParagraphElement>('#search-status')!;
  const disabledSources = restoreSelection(disabledSourcesKey, sources);
  const enabledSources = new Set(sources.filter((id) => !disabledSources.has(id)));
  const selectedTags = restoreSelection(selectedTagsKey, tags);
  const assignedTags = new Set(tags);
  let localization: Localization;
  let locations: SearchLocation[] = [];
  let tagTree: TagNode[] = [];
  let activeTagGroups: string[][] = [];

  function saveSelection(key: string, ids: Iterable<string>) {
    writeJsonPreference(key, [...ids]);
  }

  function applyTagSelection() {
    syncTagSelection();
    saveSelection(selectedTagsKey, selectedTags);
    onFilterChange();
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

  function syncTagSelection() {
    activeTagGroups = [];

    function syncBranch(node: TagNode, parentChecked: boolean) {
      const count = node.tagIds.filter((id) => selectedTags.has(id)).length;
      node.input.checked = count === node.tagIds.length;
      node.input.indeterminate = count > 0 && !node.input.checked;
      // A fully selected branch matches any of its tags as one filter.
      if (node.input.checked && !parentChecked) activeTagGroups.push(node.tagIds);
      for (const child of node.children) syncBranch(child, parentChecked || node.input.checked);
    }

    for (const node of tagTree) syncBranch(node, false);
  }

  function sourceOption(id: string, name: string) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    label.append(input);
    label.append(name);
    input.checked = enabledSources.has(id);
    input.addEventListener('change', () => {
      if (input.checked) enabledSources.add(id);
      else enabledSources.delete(id);
      saveSelection(disabledSourcesKey, sources.filter((source) => !enabledSources.has(source)));
      onFilterChange();
    });
    return label;
  }

  function tagNode(id: string, name: string, children: TagNode[]): TagNode {
    const tagIds = children.length ? children.flatMap((child) => child.tagIds) : [id];
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', name);
    input.addEventListener('change', () => {
      for (const tagId of tagIds) {
        if (input.checked) selectedTags.add(tagId);
        else selectedTags.delete(tagId);
      }
      applyTagSelection();
      if (input.checked) void track(`tag_enabled/${id}`);
    });

    const item = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'tag-row';
    row.append(input, tagIcon(id));
    item.append(row);
    const node: TagNode = { id, name, item, input, children, tagIds };
    if (children.length) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.textContent = name;
      row.append(toggle);
      const list = document.createElement('ul');
      list.append(...children.map((child) => child.item));
      item.append(list);
      const key = `night-city-control:tag-branch:${id}`;
      let expanded = readPreference(key) === 'true';
      function setExpanded(open: boolean) {
        list.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
      }
      node.showSearchMatches = (searching) => setExpanded(searching || expanded);
      toggle.addEventListener('click', () => {
        expanded = list.hidden;
        setExpanded(expanded);
        writePreference(key, String(expanded));
      });
    } else {
      row.append(name);
    }
    return node;
  }

  function renderTagTree() {
    const tagIds = new Set<string>();
    for (const id of tags) {
      const segments = id.split('.');
      while (segments.length) {
        tagIds.add(segments.join('.'));
        segments.pop();
      }
    }

    const { tagLabel, messages } = localization;
    const collator = new Intl.Collator(document.documentElement.lang);
    const childrenByParent = new Map<string, { id: string; name: string }[]>();
    const nodes = [...tagIds].map((id) => ({ id, name: tagLabel(id) }));
    nodes.sort((a, b) => collator.compare(a.name, b.name));
    for (const node of nodes) {
      const parent = node.id.substring(0, node.id.lastIndexOf('.'));
      const siblings = childrenByParent.get(parent) ?? [];
      siblings.push(node);
      childrenByParent.set(parent, siblings);
    }

    function buildBranch(parent: string): TagNode[] {
      return (childrenByParent.get(parent) ?? []).map(({ id, name }) => {
        const children = buildBranch(id);
        if (children.length && assignedTags.has(id)) {
          const generalName = messages.generalTag.replace('{tag}', () => name);
          children.push(tagNode(id, generalName, []));
        }
        return tagNode(id, name, children);
      });
    }

    tagTree = buildBranch('');
    tagOptions.replaceChildren(...tagTree.map(({ item }) => item));
    syncTagSelection();
  }

  function refineTagChoices() {
    const query = searchable(tagSearch.value);

    function updateBranch(node: TagNode, parentMatches: boolean): boolean {
      const matches = parentMatches || searchable(node.name).includes(query) || node.id.includes(query);
      let visible = matches;
      for (const child of node.children) {
        if (updateBranch(child, matches)) visible = true;
      }
      node.item.hidden = !visible;
      node.showSearchMatches?.(Boolean(query));
      return visible;
    }

    for (const node of tagTree) updateBranch(node, false);
  }

  function renderSearch() {
    const query = searchable(search.value);
    results.hidden = !query;
    const matches: Array<{ item: HTMLLIElement; rank: number }> = [];
    const byReference = query.includes(':');
    if (query) {
      const pattern = new RegExp(search.value.trim().normalize().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'iu');
      function addResult(name: string, nameMatch: RegExpExecArray | null, detail: string, rank: number, select: () => void) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const title = document.createElement('span');
        if (nameMatch) appendHighlight(title, name, nameMatch.index, nameMatch[0].length);
        else title.textContent = name;
        const subtitle = document.createElement('small');
        subtitle.textContent = detail;
        button.append(title, subtitle);
        button.addEventListener('click', select);
        item.append(button);
        matches.push({ item, rank });
        return button;
      }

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
        else if (nameMatch && searchable(name) === query) rank = 1;
        else if (nameMatch) rank = 2;
        else if (idMatches) rank = 3;

        const button = addResult(name, nameMatch, `${text.publication} · ${text.code}`, rank, select);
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
      }

      for (const { id, select } of streets) {
        const name = localization.streetName(id).normalize();
        const nameMatch = pattern.exec(name);
        if (!nameMatch) continue;

        addResult(name, nameMatch, localization.messages.searchStreet, searchable(name) === query ? 1 : 2, select);
      }
    }
    matches.sort((a, b) => a.rank - b.rank);
    resultList.replaceChildren(...matches.map(({ item }) => item));
    status.textContent = matches.length
      ? localization.messages.searchMatches.replace('{count}', () => localization.formatNumber(matches.length))
      : localization.messages.searchEmpty;
  }

  const clearButtons = [search, tagSearch].map((input) => {
    const button = input.parentElement!.querySelector('button')!;
    button.addEventListener('click', () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    });
    return button;
  });
  search.addEventListener('input', renderSearch);
  tagSearch.addEventListener('input', refineTagChoices);
  document.querySelector('#tag-match')!.addEventListener('change', onFilterChange);
  reset.addEventListener('click', () => {
    search.value = '';
    tagSearch.value = '';
    selectedTags.clear();
    matchAny.checked = true;
    syncTagSelection();
    for (const id of sources) enabledSources.add(id);
    for (const input of sourceOptions.querySelectorAll('input')) input.checked = true;
    for (const control of [search, tagSearch, matchAny]) saveControlPreference(control);
    saveSelection(selectedTagsKey, selectedTags);
    saveSelection(disabledSourcesKey, []);
    refineTagChoices();
    onFilterChange();
  });

  return {
    enabledSources,
    selectOnlyTagBranch(id: string) {
      selectedTags.clear();
      for (const tag of tags) {
        if (tag === id || tag.startsWith(`${id}.`)) selectedTags.add(tag);
      }
      applyTagSelection();
    },
    matchesTags(locationTags: string[]) {
      const match = matchAny.checked ? 'some' : 'every';
      return activeTagGroups.length === 0 || activeTagGroups[match]((group) =>
        group.some((id) => locationTags.includes(id)),
      );
    },
    setLanguage(next: Localization) {
      localization = next;
      const { messages, publicationTitle } = next;
      document.querySelector('#filter-heading')!.textContent = messages.filters;
      disabledHint.textContent = messages.filtersDisabled
        .replace('{locations}', () => messages.viewLocations)
        .replace('{view}', () => messages.viewMenu);
      document.querySelector('#location-search-label')!.textContent = messages.searchLocations;
      document.querySelector('#source-filter-heading')!.textContent = messages.filterSources;
      reset.textContent = messages.resetFilters;
      search.placeholder = messages.searchLocationsHint;
      for (const button of clearButtons) {
        button.setAttribute('aria-label', messages.clearSearch);
        button.title = messages.clearSearch;
      }
      tagHeading.textContent = messages.filterTags;
      document.querySelector('#tag-match-label')!.textContent = messages.tagMatch;
      document.querySelector('#tag-match-all-label')!.textContent = messages.tagMatchAll;
      document.querySelector('#tag-match-any-label')!.textContent = messages.tagMatchAny;
      tagSearch.placeholder = messages.searchTags;
      tagSearch.setAttribute('aria-label', messages.searchTags);
      renderTagTree();
      sourceOptions.replaceChildren(...sources.map((id) => sourceOption(id, publicationTitle(id))));
      refineTagChoices();
      panel.hidden = false;
    },
    setEnabled(enabled: boolean) {
      disabledHint.hidden = enabled;
      reset.inert = !enabled;
      for (const group of groups) group.inert = !enabled;
    },
    setLocations(visibleLocations: SearchLocation[]) {
      locations = visibleLocations;
      const count = activeTagGroups.length + sources.length - enabledSources.size;
      activeFilterCount.textContent = count ? localization.activeFilterCount(count) : '';
      activeFilterCount.hidden = count === 0;
      renderSearch();
    },
  };
}
