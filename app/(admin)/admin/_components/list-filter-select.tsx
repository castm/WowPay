'use client';

import { useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { withListParams } from './list-params';

export interface ListFilterSelectOption {
  value: string;
  label: string;
}

interface ListFilterSelectProps {
  filterKey: string;
  paramPrefix?: string;
  label: string;
  options: ListFilterSelectOption[];
  defaultValue?: string;
  currentValue: string;
}

export function ListFilterSelect({
  filterKey,
  paramPrefix,
  label,
  options,
  defaultValue,
  currentValue
}: ListFilterSelectProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function handleChange(event: React.ChangeEvent<HTMLSelectElement>): void {
    const nextValue = event.target.value;
    // The default option is stored as an absent param so URLs stay clean.
    const normalized = nextValue === defaultValue || nextValue === '' ? '' : nextValue;
    const href = withListParams(
      pathname,
      new URLSearchParams(searchParams.toString()),
      paramPrefix,
      { filters: { [filterKey]: normalized } }
    );
    startTransition(() => {
      router.replace(href, { scroll: false });
    });
  }

  return (
    <span className="wopay-list-filter">
      <select
        aria-label={label}
        value={currentValue}
        disabled={isPending}
        onChange={handleChange}
      >
        {defaultValue === undefined ? <option value="">{label}：全部</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
