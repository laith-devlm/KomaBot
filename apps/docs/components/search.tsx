'use client';

import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogListItem,
  SearchDialogOverlay,
  type SharedProps,
} from 'fumadocs-ui/components/dialog/search';
import { useDocsSearch } from 'fumadocs-core/search/client';
import { X } from 'lucide-react';
import { useRef, type ComponentProps, type KeyboardEvent } from 'react';
import { useDocsLocale } from './provider';

function Result(props: ComponentProps<typeof SearchDialogListItem>) {
  const { item } = props;
  const description = 'description' in item && typeof item.description === 'string' ? item.description : '';
  const title = item.type !== 'action' && typeof item.content === 'string' ? item.content : '';
  if (!title) return <SearchDialogListItem {...props} role="option" />;
  return (
    <SearchDialogListItem {...props} role="option" className="docs-search-result">
      <span className="docs-search-result-title" dir="auto">{title}</span>
      {description && <span className="docs-search-result-description" dir="auto">{description}</span>}
    </SearchDialogListItem>
  );
}

function activateButton(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === 'Enter') event.stopPropagation();
}

export default function DefaultSearchDialog(props: SharedProps) {
  const { locale, copy: t } = useDocsLocale();
  const { search, setSearch, query } = useDocsSearch({
    client: {
      deps: [locale],
      async search(term) {
        const { searchLocale } = await import('@/lib/search-index');
        return searchLocale(locale).search(term);
      },
    },
  });
  const items = query.data;
  const input = useRef<HTMLInputElement>(null);

  return (
    <SearchDialog search={search} onSearchChange={setSearch} isLoading={query.isLoading} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader className="docs-search-header">
          <div className="docs-search-field">
            <SearchDialogIcon aria-hidden="true" />
            <SearchDialogInput ref={input} type="search" dir="auto" aria-label={t.search} placeholder={t.search} />
            {search && <button className="docs-control" type="button" onKeyDownCapture={activateButton}
              aria-label={t.searchClear} onClick={() => { setSearch(''); input.current?.focus(); }}>
              <X aria-hidden="true" />
            </button>}
          </div>
          <SearchDialogClose className="docs-control docs-search-close" onKeyDownCapture={activateButton}>{t.close}</SearchDialogClose>
        </SearchDialogHeader>
        {query.error ? <p className="docs-search-status" role="alert">{t.searchError}</p> :
          query.isLoading ? <p className="docs-search-status" role="status">{t.searching}</p> :
          !items || items === 'empty' ? <p className="docs-search-status">{t.searchPrompt}</p> :
          items.length === 0 ? <p className="docs-search-status" role="status">{t.noResults}</p> :
          <SearchDialogList
            className="docs-search-results"
            role="listbox"
            aria-label={t.search}
            items={items}
            Item={(item) => <Result {...item} />}
          />}
      </SearchDialogContent>
    </SearchDialog>
  );
}
