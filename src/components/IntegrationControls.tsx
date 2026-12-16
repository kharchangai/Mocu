import { ChevronDown, Search, X } from "lucide-react";
import { useRef, type ReactNode } from "react";

type SearchProps = {
  label: string;
  query: string;
  onChange: (value: string) => void;
  resultLabel?: string;
};

export function IntegrationSearch({ label, query, onChange, resultLabel }: SearchProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="integration-search">
      <label className="integration-search-field">
        <Search size={17} aria-hidden="true" />
        <input ref={inputRef} type="search" aria-label={label} placeholder={label} value={query} onChange={(event) => onChange(event.target.value)} />
      </label>
      {query && (
        <button type="button" className="integration-search-clear" onClick={() => { onChange(""); inputRef.current?.focus(); }} aria-label="Clear search">
          <X size={15} aria-hidden="true" />
        </button>
      )}
      {resultLabel && <span className="integration-result-count" role="status">{resultLabel}</span>}
    </div>
  );
}

export function IntegrationEmpty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="integration-empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function IntegrationActions({ label = "More actions", children }: { label?: string; children: ReactNode }) {
  return (
    <details className="integration-actions">
      <summary>{label}<ChevronDown size={14} aria-hidden="true" /></summary>
      <div className="integration-actions-content">{children}</div>
    </details>
  );
}
