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
import { useI18n } from 'fumadocs-ui/contexts/i18n';
import { copy, defaultLocale, isLocale } from '@/lib/i18n';

export default function DefaultSearchDialog(props: SharedProps) {
  const { locale: language } = useI18n();
  const locale = language && isLocale(language) ? language : defaultLocale;
  const t = copy[locale];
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

  return (
    <SearchDialog search={search} onSearchChange={setSearch} isLoading={query.isLoading} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput type="search" aria-label={t.search} placeholder={t.search} />
          <SearchDialogClose>{t.close}</SearchDialogClose>
        </SearchDialogHeader>
        {query.error ? <p className="docs-search-status" role="alert">{t.searchError}</p> :
          query.isLoading ? <p className="docs-search-status" role="status">{t.searching}</p> :
          !items || items === 'empty' ? <p className="docs-search-status">{t.searchPrompt}</p> :
          items.length === 0 ? <p className="docs-search-status" role="status">{t.noResults}</p> :
          <SearchDialogList
            role="listbox"
            aria-label={t.search}
            items={items}
            Item={(item) => <SearchDialogListItem {...item} role="option" />}
          />}
      </SearchDialogContent>
    </SearchDialog>
  );
}
